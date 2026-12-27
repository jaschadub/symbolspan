/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * The real CLI from nothing to a served repo and back, against a live
 * YugabyteDB or PostgreSQL: setup, index, status, explore, sync, outage and recovery,
 * drop-repo, re-index. Later commands use only the config file setup wrote.
 * egress-guard.cjs fails any process that contacts a non-loopback host, so
 * this suite needs a loopback endpoint.
 */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { execFile, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { publicEnvName } from '../../src/env-names';
import { __clearAttachCachesForTests, resolveRegistryCoords } from '../../src/db/attach-resolver';
import { defaultSpannerDatabaseId, writeRepoId } from '../../src/db/spanner-config';
import { SpannerStore } from '../../src/db/spanner-store';
import { parseYugabyteEndpoint } from '../../src/db/yugabyte/endpoint';
import { RepoRouter } from '../../src/mcp/repo-router';
import { ToolHandler } from '../../src/mcp/tools';
import { RegistryStore } from '../../src/registry/registry-store';
import { startLoopbackProxy, type LoopbackProxy } from '../helpers/tcp-proxy';
import {
  BACKEND,
  FLAVOR,
  describeOmni as describeYugabyte,
  OMNI_ENDPOINT as ENDPOINT,
  omniGraphConfig,
  omniRegistryCoords,
} from '../helpers/yugabyte-test-env';

const CLI = path.join(__dirname, '..', '..', 'dist', 'bin', 'codegraph.js');
const EGRESS_GUARD = path.join(__dirname, '..', 'helpers', 'egress-guard.cjs');
const uniq = `${process.pid % 100000}${Math.floor(Math.random() * 1000)}`;
const REG_DB = `cg-ybjreg-${uniq}`;
const REPO_ID = `acme/yb-journey-${uniq}`;

const BASE =
  'export function chargeCard(amount: number): string {\n  return receiptFor(amount);\n}\n' +
  'export function receiptFor(amount: number): string {\n  return `receipt:${amount}`;\n}\n';
const WITH_REFUND = `${BASE}export function refundCard(id: string): string {\n  return id;\n}\n`;

describeYugabyte(`${FLAVOR.name} journey through the CLI`, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-ybj-'));
  const repo = path.join(tmp, 'repo');
  const configFile = path.join(tmp, 'config', 'symbolspan', 'config.json');
  const savedXdg = process.env.XDG_CONFIG_HOME;
  let proxy: LoopbackProxy;
  let router: RepoRouter;
  let tools: ToolHandler;

  const cli = (...args: string[]): Promise<{ code: number; out: string }> => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const k of Object.keys(env)) if (/^SPANNERCG_(SPANNER|REGISTRY)_/.test(k)) delete env[k];
    Object.assign(env, {
      XDG_CONFIG_HOME: path.join(tmp, 'config'),
      APPDATA: path.join(tmp, 'config'),
      SPANNERCG_NO_WATCH: '1',
      SPANNERCG_NO_DAEMON: '1',
      SPANNERCG_TELEMETRY: '0',
      NODE_OPTIONS: `${env.NODE_OPTIONS ?? ''} --require ${EGRESS_GUARD}`.trim(),
    });
    return new Promise((resolve) => {
      const child = execFile(
        process.execPath, [CLI, ...args],
        { cwd: repo, env, encoding: 'utf-8', timeout: 120_000, maxBuffer: 10 << 20 },
        (err, stdout, stderr) => resolve({ code: err ? Number(err.code ?? 1) : 0, out: stdout + stderr })
      );
      child.stdin?.end();
    });
  };
  const commit = (source: string): void => {
    fs.writeFileSync(path.join(repo, 'src', 'billing.ts'), source);
    execFileSync('git', ['add', '-A'], { cwd: repo });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'x'], { cwd: repo });
  };
  const explore = async (query: string): Promise<string> =>
    (await tools.execute('symbolspan_explore', { query, repo: REPO_ID })).content[0]?.text ?? '';

  beforeAll(async () => {
    proxy = await startLoopbackProxy(parseYugabyteEndpoint(ENDPOINT, FLAVOR).address.split(',')[0]!);
    process.env.XDG_CONFIG_HOME = path.join(tmp, 'config');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo });
    writeRepoId(repo, REPO_ID);
    commit(BASE);
  });
  afterAll(async () => {
    router?.closeAll();
    await proxy?.close();
    const stores = [
      RegistryStore.open(omniRegistryCoords(REG_DB)),
      SpannerStore.open(omniGraphConfig(defaultSpannerDatabaseId(REPO_ID))),
    ];
    for (const s of stores) {
      await s.dropDatabase().catch(() => undefined);
      await s.close().catch(() => undefined);
    }
    if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = savedXdg;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('setup refuses what it cannot use, then saves a working connection, twice', async () => {
    const setup = (endpoint: string): Promise<{ code: number; out: string }> =>
      cli('setup', '--backend', BACKEND, '--endpoint', endpoint, '--registry-db', REG_DB);
    const closed = await setup('127.0.0.1:49199');
    expect(closed.code).not.toBe(0);
    expect(closed.out).toContain(`Could not reach ${FLAVOR.name} (${BACKEND} @ 127.0.0.1:49199)`);
    const leaky = await setup(`postgresql://u:hunter2@${proxy.endpoint}`);
    expect(leaky.code).not.toBe(0);
    expect(leaky.out).toContain(publicEnvName(FLAVOR.passwordVariable));
    expect(leaky.out).not.toContain('hunter2');
    expect(fs.existsSync(configFile)).toBe(false);

    for (let run = 0; run < 2; run++) {
      const ok = await setup(proxy.endpoint);
      expect(ok.out).toContain(`Connected to ${BACKEND} @ ${proxy.endpoint}`);
      expect(ok.code).toBe(0);
    }
    expect(JSON.parse(fs.readFileSync(configFile, 'utf-8'))).toEqual({
      backend: BACKEND,
      endpoint: parseYugabyteEndpoint(proxy.endpoint, FLAVOR).normalized,
      registryDatabase: REG_DB,
    });
  });

  it('indexes, reports status, and serves explore', async () => {
    const index = await cli('index', repo, '--store-source');
    expect(index.code, index.out).toBe(0);
    const status = await cli('status');
    expect(status.out).toContain(`Instance:  ${BACKEND} @ ${proxy.endpoint}`);
    expect(status.out).toContain(REPO_ID);

    __clearAttachCachesForTests();
    router = new RepoRouter(resolveRegistryCoords()!, { resolveFreshnessTtlMs: 0 });
    tools = new ToolHandler(null);
    tools.setRepoRouter(router);
    const text = await explore('chargeCard');
    expect(text).toContain('receiptFor');
  });

  it('serves a synced symbol without reopening', async () => {
    commit(WITH_REFUND);
    const sync = await cli('sync', repo, '--store-source');
    expect(sync.code, sync.out).toBe(0);
    expect(await explore('refundCard')).toContain('refundCard(id: string)');
    // The same symbol, asked for in plain words.
    expect(await explore('how are cards refunded')).toContain('refundCard(id: string)');
  });

  it('ranks by the stored text of files', async () => {
    // The names are the same, so only the bodies tell the files apart.
    const settle = (body: string) => `export function settleAccount(id: string): string {\n  ${body}\n  return id;\n}\n`;
    fs.writeFileSync(path.join(repo, 'src', 'a.ts'), settle('const plain = id;'));
    fs.writeFileSync(path.join(repo, 'src', 'b.ts'), settle('// Ask the insurer first, then wait for the insurer.'));
    commit(WITH_REFUND);
    const sync = await cli('sync', repo, '--store-source');
    expect(sync.code, sync.out).toBe(0);
    const text = await explore('how is an account settled with the insurer');
    expect(text.match(/^\*\*`([^`]+)`/m)?.[1]).toBe('src/b.ts');
  });

  it('fails fast while the server is away and recovers when it returns', async () => {
    await proxy.pause();
    try {
      const start = Date.now();
      const outage = await explore('refundCard');
      expect(Date.now() - start).toBeLessThan(6_000);
      expect(outage).toContain(proxy.endpoint);
      expect(outage).not.toMatch(/gcloud|spannercg-omni/);
      const status = await cli('status');
      expect(status.out).toMatch(/ECONNREFUSED/);
      expect(status.out).not.toMatch(/gcloud|spannercg-omni/);
    } finally {
      await proxy.resume();
    }
    expect(await explore('refundCard')).toContain('refundCard(id: string)');
  });

  it('drops the repo and re-indexes it under the same name with nothing left over', async () => {
    router.closeAll();
    const drop = await cli('drop-repo', REPO_ID, repo, '--yes');
    expect(drop.code, drop.out).toBe(0);
    expect(drop.out).not.toMatch(/gcloud|Omni/);
    commit(BASE);
    const index = await cli('index', repo, '--store-source');
    expect(index.code, index.out).toBe(0);
    const store = SpannerStore.open(omniGraphConfig(defaultSpannerDatabaseId(REPO_ID)));
    try {
      expect((await store.searchNodes('chargeCard')).length).toBeGreaterThan(0);
      expect((await store.searchNodes('refundCard')).some((r) => r.node.name === 'refundCard')).toBe(false);
    } finally {
      await store.close();
    }
  });
});
