/**
 * Private mode over a real database: after a push nothing in any table holds a
 * body, a value or (with "no-comments") a comment, turning the mode on cleans a
 * graph that had them, and a sync without local state does not lose symbols.
 * Gate: SPANNERCG_OMNI_ENDPOINT=host:port (skipped otherwise).
 */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SpannerStore } from '../src/db/spanner-store';
import { OMNI_ENDPOINT, describeOmni, omniGraphConfig, requireOrSkipOmni } from './helpers/omni-test-env';

const CLI = path.join(__dirname, '..', 'dist', 'bin', 'codegraph.js');
const RUN = Date.now().toString(36);
const GRAPH_DB = `cg-private-${RUN}`;
const REPO = `acme/private-${RUN}`;
const REG_DB = `cg-privatereg-${RUN}`;

const FILES: Record<string, string> = {
  'keys.py': 'API_KEY = "VALUE_a"\n\n\n# COMMENT_a\ndef connect(host, key="VALUE_b"):\n    return open("BODY_a" + host + key)\n',
  'app.py': 'from keys import connect\n\n\nclass App:\n    def start(self):\n        # COMMENT_b\n        limit = "BODY_b"\n        return connect(limit)\n',
  'other.py': 'def unrelated(n=7):\n    return "BODY_c"\n',
};

let dir: string;

function cli(args: string[]): string {
  return execFileSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    encoding: 'utf8',
    stdio: 'pipe',
    env: {
      ...process.env,
      XDG_CONFIG_HOME: path.join(dir, '.git', 'xdg'),
      SPANNERCG_NO_WATCHDOG: '1',
      SPANNERCG_WASM_RELAUNCHED: '1',
      SPANNERCG_TELEMETRY: '0',
      SPANNER_DISABLE_BUILTIN_METRICS: 'true',
      SPANNERCG_SPANNER_BACKEND: 'omni',
      SPANNERCG_SPANNER_DATABASE: GRAPH_DB,
      SPANNERCG_SPANNER_ENDPOINT: OMNI_ENDPOINT,
      SPANNERCG_REGISTRY_DATABASE: REG_DB,
      SPANNERCG_REGISTRY_REPO_ID: REPO,
    } as NodeJS.ProcessEnv,
  });
}

function configure(privateMode: unknown): void {
  fs.writeFileSync(path.join(dir, 'symbolspan.json'), JSON.stringify({
    repoId: REPO, privateMode,
  }));
}

/** Everything the graph stores for the test's files, as one text. */
async function stored(): Promise<{ text: string; symbols: string[]; calls: number }> {
  const store = SpannerStore.open(omniGraphConfig(GRAPH_DB));
  try {
    const paths = Object.keys(FILES);
    const nodes = await store.getNodesByFilePaths(paths);
    const edges = await store.getEdgesBySourceFiles(paths);
    const refs = await store.getUnresolvedRefsByFiles(paths);
    const contents = [...(await store.getFileContents(paths)).values()];
    return {
      text: JSON.stringify([nodes, edges, refs, contents]),
      symbols: nodes.map((n) => n.qualifiedName).sort(),
      calls: edges.filter((e) => e.kind === 'calls').length,
    };
  } finally {
    await store.close();
  }
}

describeOmni('private mode over Omni', () => {
  let before: Awaited<ReturnType<typeof stored>>;

  beforeAll(async (ctx) => {
    await requireOrSkipOmni(ctx);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-private-'));
    for (const [name, text] of Object.entries(FILES)) fs.writeFileSync(path.join(dir, name), text);
    configure(undefined);
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
    git('init', '-q'); git('add', '-A');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
    cli(['index', '--quiet', '--store-source', '--no-local-state']);
    before = await stored();
  }, 180_000);

  afterAll(async () => {
    if (!dir) return;
    for (const db of [GRAPH_DB, REG_DB]) {
      const store = SpannerStore.open(omniGraphConfig(db));
      await store.dropDatabase().catch(() => undefined);
      await store.close().catch(() => undefined);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it('starts from a graph that holds bodies, values and comments', () => {
    for (const marker of ['BODY_a', 'BODY_b', 'BODY_c', 'VALUE_a', 'VALUE_b', 'COMMENT_a']) expect(before.text).toContain(marker);
    expect(before.calls).toBeGreaterThan(0);
  });

  it('removes bodies and values when it is turned on, and keeps every symbol', async () => {
    configure(true);
    cli(['sync', '--quiet', '--store-source', '--no-local-state']);
    const after = await stored();
    expect(after.text).not.toMatch(/BODY_|VALUE_/);
    expect(after.text).toContain('COMMENT_a');
    expect(after.symbols).toEqual(before.symbols);
    expect(after.calls).toBe(before.calls);
  }, 120_000);

  it('removes comments too with "no-comments"', async () => {
    configure('no-comments');
    cli(['sync', '--quiet', '--no-local-state']);
    const after = await stored();
    expect(after.text).not.toMatch(/BODY_|VALUE_|COMMENT_/);
    expect(after.symbols).toEqual(before.symbols);
  }, 120_000);

  it('stays on for a clone without the setting, also for a changed file', async () => {
    configure(undefined);
    fs.appendFileSync(path.join(dir, 'other.py'), '\n\ndef added(k="VALUE_c"):\n    return "BODY_d"\n');
    cli(['sync', '--quiet', '--store-source', '--no-local-state']);
    const after = await stored();
    expect(after.text).not.toMatch(/BODY_|VALUE_|COMMENT_/);
    expect(after.symbols).toEqual([...before.symbols, 'added'].sort());
    expect(after.calls).toBe(before.calls);
  }, 120_000);

  it('shows none of it in a lookup from a checkout that has the files', () => {
    for (const args of [
      ['explore', 'connect App start unrelated'],
      ['explore', 'how does the app connect to a host'],
      ['node', 'connect', '--repo', REPO],
      ['node', '--file', 'keys.py', '--repo', REPO],
      ['query', 'API_KEY', '--repo', REPO],
      ['query', 'connect', '--json', '--repo', REPO],
      ['uses', 'connect', 'API_KEY'],
    ]) {
      const out = cli(args);
      expect(out).not.toMatch(/BODY_|VALUE_|COMMENT_/);
      expect(out).toMatch(/connect|API_KEY/);
    }
    expect(cli(['explore', 'connect'])).toContain('Private mode is on');
  }, 120_000);

  it('brings everything back when it is turned off', async () => {
    configure(false);
    cli(['sync', '--quiet', '--store-source', '--no-local-state']);
    const after = await stored();
    for (const marker of ['BODY_a', 'BODY_b', 'VALUE_a', 'COMMENT_a']) expect(after.text).toContain(marker);
  }, 120_000);
});
