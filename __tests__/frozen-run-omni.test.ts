/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * A publish that is frozen for longer than SPANNERCG_JOB_TTL_MS and wakes up
 * after a newer publish finished must not change anything. Each case freezes
 * the real CLI (SIGSTOP) right before one of its writes, past every check that
 * comes before it. Linux only: it reads /proc.
 */
import { expect, it } from 'vitest';
import { execFileSync, spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SpannerStore } from '../src/db/spanner-store';
import { RegistryStore } from '../src/registry/registry-store';
import { OMNI_ENDPOINT, describeOmni, omniGraphConfig, omniRegistryCoords } from './helpers/omni-test-env';

const DIST = path.join(__dirname, '..', 'dist');
const CLI = path.join(DIST, 'bin', 'codegraph.js');
const REPO = 'org/frozen';
const TTL_MS = 5_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Publish commit two, freeze it at `freezeAt`, publish commit three from
 *  another clone, wake the first run up, and compare what readers see. */
async function overtake(label: string, freezeAt: string) {
  const id = `${label}-${process.pid % 10000}-${Date.now() % 10000}`;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-frozen-'));
  const [slow, fast] = [path.join(root, 'slow'), path.join(root, 'fast')];
  const env = {
    ...process.env,
    SPANNERCG_SPANNER_BACKEND: 'omni',
    SPANNERCG_SPANNER_ENDPOINT: OMNI_ENDPOINT,
    SPANNERCG_SPANNER_DATABASE: `cg-it-frz-g-${id}`,
    SPANNERCG_REGISTRY_DATABASE: `cg-it-frz-r-${id}`,
    SPANNERCG_REGISTRY_REPO_ID: REPO,
    SPANNERCG_JOB_TTL_MS: String(TTL_MS),
    SPANNERCG_NO_WATCHDOG: '1',
    SPANNERCG_PPID_POLL_MS: '0',
    SPANNERCG_WASM_RELAUNCHED: '1', // the spawned pid is the worker itself
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf-8' }).trim();
  const cli = (cwd: string, ...args: string[]) => execFileSync(process.execPath, [CLI, ...args], { cwd, env, stdio: 'pipe' });
  const commit = (cwd: string, text: string, message: string) => {
    fs.writeFileSync(path.join(cwd, 'a.ts'), text);
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-qm', message);
  };
  const graph = SpannerStore.open(omniGraphConfig(env.SPANNERCG_SPANNER_DATABASE));
  const registry = RegistryStore.open(omniRegistryCoords(env.SPANNERCG_REGISTRY_DATABASE));
  let run: ReturnType<typeof spawn> | undefined;
  try {
    fs.mkdirSync(slow);
    git(slow, 'init', '-q');
    commit(slow, 'export function one(): void {}\n', 'one');
    cli(slow, 'index', '--no-local-state');
    commit(slow, 'export function removedInThree(): void {}\n', 'two');
    git(root, 'clone', '-q', slow, fast);
    commit(fast, 'export function three(): void {}\n', 'three');
    const three = git(fast, 'rev-parse', 'HEAD');

    const preload = path.join(root, 'freeze.cjs');
    fs.writeFileSync(preload, `
      const { SpannerStore } = require(${JSON.stringify(path.join(DIST, 'db', 'spanner-store.js'))});
      const { RegistryStore } = require(${JSON.stringify(path.join(DIST, 'registry', 'registry-store.js'))});
      let frozen = false;
      const freeze = () => { if (!frozen) { frozen = true; process.kill(process.pid, 'SIGSTOP'); } };
      ${freezeAt}`);
    const child = (run = spawn(process.execPath, ['--require', preload, CLI, 'sync', '--no-local-state'], { cwd: slow, env }));
    let output = '';
    child.stdout!.on('data', (d) => (output += d));
    child.stderr!.on('data', (d) => (output += d));
    const exited = new Promise<number | null>((r) => child.on('exit', r));
    const stopped = () => /^State:\s+T/m.test(fs.readFileSync(`/proc/${child.pid}/status`, 'utf-8'));
    for (let i = 0; !stopped(); i++) {
      if (i > 300 || child.exitCode !== null) throw new Error(`never froze:\n${output}`);
      await sleep(100);
    }

    await sleep(TTL_MS + 1_000);
    cli(fast, 'sync', '--no-local-state');
    const seen = async () => ({
      graph: await graph.dumpGraphForVerification(),
      files: (await graph.getAllFiles()).map((f) => [f.path, f.contentHash]),
      symbolReceipts: [...(await registry.getRegistryFiles(REPO))],
      stamp: await graph.getMetadata('indexed_commit_sha'),
      totals: await graph.getMetadata('agg_graph_stats'),
      head: await registry.getRepoHeadSha(REPO),
    });
    const before = await seen();
    expect(before).toMatchObject({ stamp: three, head: three });
    expect(before.graph.nodes.join()).toContain('three');

    child.kill('SIGCONT');
    const code = await exited;
    expect(await seen()).toEqual(before);
    expect(code).not.toBe(0);
    expect(output).toMatch(/newer indexing run has taken over/);
  } finally {
    run?.kill('SIGKILL');
    await graph.dropDatabase().catch(() => undefined);
    await registry.dropDatabase().catch(() => undefined);
    await Promise.all([graph.close(), registry.close()]);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describeOmni('a run that wakes up after a newer run has published', () => {
  it('does not delete the newer files', async () => {
    await overtake('delete', `
      const real = SpannerStore.prototype.batchWrite;
      SpannerStore.prototype.batchWrite = function (...args) { freeze(); return real.apply(this, args); };`);
  }, 180_000);

  it('does not write its files over the newer graph', async () => {
    await overtake('data', `
      const real = SpannerStore.prototype.storeFileBundles;
      SpannerStore.prototype.storeFileBundles = function (...args) { freeze(); return real.apply(this, args); };`);
  }, 180_000);

  it('does not write its commit over the newer one', async () => {
    await overtake('stamp', `
      const real = SpannerStore.prototype.setMetadata;
      SpannerStore.prototype.setMetadata = function (key, value) {
        if (key === 'indexed_commit_sha') freeze();
        return real.call(this, key, value);
      };`);
  }, 180_000);

  it('does not write its symbol table over the newer one', async () => {
    await overtake('symbols', `
      const real = RegistryStore.prototype.pushFileBundles;
      RegistryStore.prototype.pushFileBundles = function (repo, bundles, removed, existing, check, ...rest) {
        return real.call(this, repo, bundles, removed, existing, async () => { await check(); freeze(); }, ...rest);
      };`);
  }, 180_000);
});
