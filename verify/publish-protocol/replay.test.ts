/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Runs the real publish code (CodeGraph.pushToSpanner) against a live
 * YugabyteDB, one step at a time, with several runs interleaved. Each step
 * waits at a gate until the test lets it go, so a test can stop, fail or
 * freeze a run between any two steps of PublishProtocol.tla.
 *
 * See VERIFY.md for how to run it. Set TRACE_DIR to keep a log of every
 * schedule for the trace check.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AsyncLocalStorage } from 'async_hooks';
import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Client } from 'pg';
import { CodeGraph } from '../../src/index';
import { GraphMovedError, readRestingEpoch } from '../../src/db/resting-graph';
import { SpannerStore } from '../../src/db/spanner-store';
import { hydrateDirtyFilesForPush, hydrateScratchFromRemote } from '../../src/db/spanner-hydrate';
import { pushVersion } from '../../src/db/spanner-push';
import { PRIVATE_MODE_KEY } from '../../src/private-mode';
import { parseYugabyteEndpoint } from '../../src/db/yugabyte/endpoint';
import { RegistryStore } from '../../src/registry/registry-store';
import { JobLedger, type JobHandle } from '../../src/registry/job-ledger';
import { omniGraphConfig, omniRegistryCoords, OMNI_ENDPOINT } from '../../__tests__/helpers/yugabyte-test-env';

type Shape = 'removed' | 'added';
type FileName = 'a' | 'b' | 'c';
const FILES: FileName[] = ['a', 'b', 'c'];
const REPO = 'verify/publish';
const FENCE = `writer_epoch:${REPO}`;
const SUFFIX = `${process.pid}-${Date.now() % 100000}`;
const GRAPH_DB = `cg-verify-g-${SUFFIX}`;
const REGISTRY_DB = `cg-verify-r-${SUFFIX}`;
const TRACE_DIR = process.env.TRACE_DIR;
const RANDOM_RUNS = Number(process.env.RANDOM_RUNS ?? 12);

/* eslint-disable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------------------
// Runs and gates
// ---------------------------------------------------------------------------
/** Who runs: the Symbolspan version (1 is the one that wrote the first graph)
 *  and whether it is a CI-style sync, `sync --no-local-state`. */
interface Kind { version?: 1 | 2; ci?: boolean }
/** The version in `files.extractor_version`. All runs here execute this build,
 *  so a run of version 1 reads and writes the two names swapped. */
const NEW = pushVersion('off');
const OLD = '0.0.1-old';
const swap = (v: string | undefined): string | undefined => (v === NEW ? OLD : v === OLD ? NEW : v);

interface Step { action: string; files?: string[]; commit?: number }

class Run {
  waiting: { step: Step; go: (how: 'go' | 'error') => void } | null = null;
  ended = false;
  error: Error | null = null;
  injected = false;
  crashed = false;
  handle: JobHandle | null = null;
  fencing = 0;
  uploading = '';
  deleting: string[] = [];
  restoring = false;
  hydrating = false;
  private wake: () => void = () => undefined;

  constructor(readonly id: string, readonly commit: number, readonly version: 1 | 2, readonly ci: boolean) {}

  arrive(step: Step): Promise<'go' | 'error'> {
    return new Promise((go) => { this.waiting = { step, go }; this.wake(); });
  }
  finish(error: Error | null): void { this.ended = true; this.error = error; this.wake(); }
  /** Until the run stands at a gate or has ended. */
  async settle(): Promise<void> {
    while (!this.waiting && !this.ended) await new Promise<void>((r) => { this.wake = r; });
  }
  get next(): string { return this.waiting?.step.action ?? 'end'; }
}

const current = new AsyncLocalStorage<Run>();
let log: string[] = [];
let shape: Shape = 'removed';

async function gate<T>(step: Step, real: () => Promise<T>, happened: (result: T) => string | null = () => step.action): Promise<T> {
  const run = current.getStore();
  if (!run) return real();
  if ((await run.arrive(step)) === 'error') {
    run.injected = true;
    throw Object.assign(new Error('injected: connection lost'), { code: 14 });
  }
  const result = await real();
  const action = happened(result);
  if (action) await record(run, { ...step, action });
  return result;
}

/** Replace a method on a class, private ones too. */
function wrap(cls: { prototype: any }, name: string, by: (run: Run, real: () => Promise<any>, args: any[], self: any) => Promise<any>): void {
  const original = cls.prototype[name];
  if (typeof original !== 'function') throw new Error(`${name} is gone: update the harness and VERIFY.md`);
  cls.prototype[name] = function (this: any, ...args: any[]) {
    const run = current.getStore();
    const real = () => original.apply(this, args);
    return run ? by(run, real, args, this) : real();
  };
}

const short = (p: string): string => p.replace(/\.ts$/, '');

function installGates(): void {
  wrap(RegistryStore, 'getRepoHeadSha', (run, real) =>
    gate({ action: 'ReadHead', commit: run.commit }, real, (sha) => (commitOf(sha) <= run.commit ? 'ReadHead' : null)));
  wrap(JobLedger, 'claim', (run, real) =>
    gate({ action: 'Claim' }, async () => {
      const r = await real();
      if (r.claimed) run.handle = r.handle;
      return r;
    }, (r) => (r.claimed ? 'Claim' : r.reason === 'graph-moved' ? 'IndexAll' : 'ClaimRefused')));
  wrap(JobLedger, 'restingEpoch', (run, real) => gate({ action: 'Begin', commit: run.commit }, real));
  wrap(SpannerStore, 'casMetadata', (run, real) => {
    const first = run.fencing++ === 0;
    return gate({ action: first ? 'TakeFence' : 'Refence' }, async () => {
      const ok = await real();
      if (ok) run.fencing = 9;
      return ok;
    }, (ok) => (first ? 'TakeFence' : ok ? 'Refence' : null));
  });
  wrap(SpannerStore, 'getMetadata', (run, real, [key]) => {
    // The hydrate asks for the level between its inventory and its row reads.
    if (run.hydrating && key === PRIVATE_MODE_KEY) return gate({ action: 'Pull' }, real);
    if (key !== FENCE) return real();
    if (run.fencing === 1) return gate({ action: 'ReadFence' }, real);
    return gate({ action: 'Guard' }, real, (v) => (v === String(run.handle!.epoch) ? 'Guard' : null));
  });
  wrap(JobLedger, 'fastForwardEpoch', (_run, real) =>
    gate({ action: 'FastForward' }, real, (ok) => (ok ? 'FastForward' : null)));
  wrap(SpannerStore, 'getAllFiles', (run, real) =>
    gate({ action: run.hydrating ? 'Inventory' : 'Diff' }, async () => {
      const files = await real();
      return run.version === 2 ? files : files.map((f: any) => ({ ...f, extractorVersion: swap(f.extractorVersion) }));
    }));
  wrap(JobLedger, 'persistPlannedFiles', (_run, real) =>
    gate({ action: 'Plan' }, real, (ok) => (ok ? 'Plan' : null)));
  wrap(JobLedger, 'transition', (_run, real, args) => {
    const action = args[2] === 'PUSH_GRAPH' ? 'ToPushGraph' : 'ToPushRegistry';
    return gate({ action }, real, (ok) => (ok ? action : null));
  });
  wrap(JobLedger, 'commitPoint', (_run, real) =>
    gate({ action: 'Commit' }, real, (ok) => (ok ? 'Commit' : 'CommitRefused')));
  wrap(JobLedger, 'fail', async (run, real) => {
    const ok = await real();
    await record(run, { action: run.injected ? 'Error' : 'Stopped' });
    return ok;
  });
  wrap(SpannerStore, 'deleteFiles', (run, real, [paths]) => { run.deleting = paths; return real(); });
  wrap(SpannerStore, 'storeFileBundles', (run, real, [bundles]) => {
    if (bundles.length !== 1) throw new Error('the model has one file to a slab');
    run.uploading = bundles[0].file.path;
    if (run.version === 1) bundles[0].file.extractorVersion = swap(bundles[0].file.extractorVersion);
    return real();
  });
  wrap(SpannerStore, 'insertEdges', async (run, real) => {
    run.restoring = true;
    try { return await real(); } finally { run.restoring = false; }
  });
  wrap(SpannerStore, 'q', (_run, real, [sql]) =>
    /^SELECT id FROM nodes WHERE file_path IN/.test(sql) ? gate({ action: 'DeleteRead' }, real) : real());
  wrap(SpannerStore, 'batchWrite', (run, real, [groups]) => {
    if (groups.length === 0) return real();
    const { kind, table } = groups[0].mutations[0];
    if (table === 'project_metadata') return real(); // a fenced setMetadata, gated below
    const file = [run.uploading];
    const step: Step | undefined = ({
      'delete edges': { action: 'DeleteIncoming' },
      'delete nodes': { action: 'DeleteNodes', files: run.deleting },
      'delete unresolved_refs': { action: 'DeleteNodes', files: run.deleting },
      'delete files': { action: 'DeleteReceipt', files: run.deleting },
      'upsert nodes': { action: 'UploadNodes', files: file },
      'upsert edges': run.restoring ? { action: 'Restore' } : { action: 'UploadEdges', files: file },
      'upsert files': { action: 'UploadReceipt', files: file },
    } as Record<string, Step>)[`${kind} ${table}`];
    if (!step) throw new Error(`the model has no step for: ${kind} ${table}`);
    return gate(step, real);
  });
  wrap(SpannerStore, 'setMetadata', (_run, real, [key]) =>
    key === 'indexed_commit_sha' ? gate({ action: 'Stamp' }, real) : real());
}

// ---------------------------------------------------------------------------
// Two commits, in the two shapes of the model, and one clone for each run
// ---------------------------------------------------------------------------
const a = (other: string): string =>
  `export function target(): number {\n  return 1;\n}\nexport function ${other}(): number {\n  return 2;\n}\n`;
const SOURCE: Record<FileName, [string, string]> = {
  a: [a('before'), a('after')],
  b: Array(2).fill("import { target } from './a';\nexport function caller(): number {\n  return target();\n}\n") as [string, string],
  c: Array(2).fill('export function lonely(): number {\n  return 3;\n}\n') as [string, string],
};
const verAt = (f: FileName, commit: number, s: Shape = shape): number =>
  f === 'a' ? commit : f === 'b' ? 1 : (s === 'removed') === (commit === 1) ? 1 : 0;

let root: string;
const shas: Record<Shape, string[]> = { removed: [], added: [] };
const commitOf = (sha: string | null): number => (sha ? shas[shape].indexOf(sha) + 1 : 0);
const clones = new Map<string, CodeGraph>();
/** Node rows of each file at each version, from a clean local index. */
const nodeRows: Record<Shape, Partial<Record<FileName, string[]>>> = { removed: {}, added: {} };

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.email=t@example.org', '-c', 'user.name=t', ...args], { cwd, stdio: 'pipe' }).toString().trim();

function makeOrigin(s: Shape): void {
  const dir = path.join(root, s);
  fs.mkdirSync(dir);
  git(dir, 'init', '-q');
  for (const commit of [1, 2]) {
    for (const f of FILES) {
      const file = path.join(dir, `${f}.ts`);
      if (verAt(f, commit, s)) fs.writeFileSync(file, SOURCE[f][verAt(f, commit, s) - 1]!);
      else fs.rmSync(file, { force: true });
    }
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', `v${commit}`);
    shas[s].push(git(dir, 'rev-parse', 'HEAD'));
  }
}

const describeRows = (rows: any[]): string =>
  JSON.stringify(rows.map((r) => [r.id, Number(r.start_line), Number(r.end_line)]).sort());

async function clone(id: string, commit: number): Promise<CodeGraph> {
  const key = `${shape}-${commit}-${id}`;
  const known = clones.get(key);
  if (known) return known;
  const dir = path.join(root, key);
  git(root, 'clone', '-q', path.join(root, shape), key);
  git(dir, 'checkout', '-q', shas[shape][commit - 1]!);
  const cg = await CodeGraph.init(dir, { index: false });
  await cg.indexAll();
  clones.set(key, cg);
  const local = (cg as any).db.getDb();
  for (const f of FILES) {
    const rows = local.prepare('SELECT id, start_line, end_line FROM nodes WHERE file_path = ?').all(`${f}.ts`);
    if (rows.length > 0) (nodeRows[shape][f] ??= [])[verAt(f, commit)] = describeRows(rows);
  }
  return cg;
}

// ---------------------------------------------------------------------------
// The databases
// ---------------------------------------------------------------------------
let graph: Client;
let registry: Client;

interface Remote {
  nodes: Record<FileName, number>; receipt: Record<FileName, number>; writer: Record<FileName, number>;
  edge: boolean; stamp: number; fence: number; head: number; writerEpoch: number; free: boolean; published: boolean;
}

async function remote(): Promise<Remote> {
  const [n, f, e, m, r, j] = await Promise.all([
    graph.query('SELECT id, file_path, start_line, end_line FROM nodes'),
    graph.query('SELECT path, content_hash, extractor_version FROM files'),
    graph.query("SELECT count(*)::int AS n FROM edges WHERE source_file_path = 'b.ts' AND kind = 'calls'"),
    graph.query('SELECT key, value FROM project_metadata WHERE key = ANY($1)', [[FENCE, 'indexed_commit_sha']]),
    registry.query('SELECT head_sha, writer_epoch::int AS e, active_job_id FROM repos'),
    registry.query("SELECT 1 FROM index_jobs j JOIN repos r USING (repo_id) WHERE j.state = 'DONE' AND j.epoch = r.writer_epoch"),
  ]);
  const meta = new Map(m.rows.map((x) => [x.key, x.value]));
  const nodes = {} as Remote['nodes'];
  const receipt = {} as Remote['receipt'];
  const writer = {} as Remote['writer'];
  for (const x of FILES) {
    const rows = n.rows.filter((y) => y.file_path === `${x}.ts`);
    const known = nodeRows[shape][x] ?? [];
    const at = known.indexOf(describeRows(rows));
    const partOf = known.some((k) => k && rows.every((y) => k.includes(describeRows([y]).slice(1, -1))));
    nodes[x] = rows.length === 0 ? 0 : at > 0 ? at : partOf ? 8 : 9;
    const row = f.rows.find((y) => y.path === `${x}.ts`);
    receipt[x] = row ? SOURCE[x].findIndex((s) => sha256(s) === row.content_hash) + 1 : 0;
    writer[x] = row ? (row.extractor_version === OLD ? 1 : 2) : 0;
  }
  return {
    nodes, receipt, writer, edge: e.rows[0].n > 0,
    stamp: commitOf(meta.get('indexed_commit_sha') ?? null), fence: Number(meta.get(FENCE) ?? 0),
    head: commitOf(r.rows[0].head_sha), writerEpoch: r.rows[0].e, free: r.rows[0].active_job_id === null,
    published: j.rows.length > 0,
  };
}
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

async function record(run: Run, step: Step): Promise<void> {
  const files = step.files?.map(short) ?? [undefined];
  const s = await remote();
  const job = run.handle
    ? (await registry.query('SELECT state FROM index_jobs WHERE job_id = $1', [run.handle.jobId])).rows[0].state
    : 'none';
  const each = (o: Record<FileName, number>): string => `[a |-> ${o.a}, b |-> ${o.b}, c |-> ${o.c}]`;
  const bool = (b: boolean): string => String(b).toUpperCase();
  files.forEach((file, i) => {
    log.push(
      `[action |-> "${step.action}", run |-> "${run.id}", version |-> ${run.version}, ci |-> ${bool(run.ci)}, shape |-> "${shape}", file |-> "${file ?? ''}", ` +
      `commit |-> ${step.commit ?? 0}, read |-> ${bool(i === files.length - 1)}, nodes |-> ${each(s.nodes)}, ` +
      `receipt |-> ${each(s.receipt)}, writer |-> ${each(s.writer)}, edge |-> ${bool(s.edge)}, stamp |-> ${s.stamp}, fence |-> ${s.fence}, ` +
      `head |-> ${s.head}, writerEpoch |-> ${s.writerEpoch}, free |-> ${bool(s.free)}, job |-> "${job}"]`
    );
  });
}

/** Commit 1 published by one run of the old version: the first state of the model. */
async function reset(s: Shape, staleFence = 0): Promise<void> {
  shape = s;
  log = [];
  for (const t of ['nodes', 'files', 'unresolved_refs', 'project_metadata']) await graph.query(`DELETE FROM ${t}`);
  await registry.query('DELETE FROM repos');
  await (await clone('base', 1)).pushToSpanner();
  await clone('base', 2); // its node rows
  await graph.query('UPDATE files SET extractor_version = $1', [OLD]);
  if (staleFence) { // as if the registry had been purged since
    await registry.query('DELETE FROM index_jobs');
    await registry.query('UPDATE repos SET writer_epoch = 0');
    await graph.query('UPDATE project_metadata SET value = $2 WHERE key = $1', [FENCE, String(staleFence)]);
  }
}

// ---------------------------------------------------------------------------
// Driving runs
// ---------------------------------------------------------------------------
async function start(id: string, commit: number, { version = 1, ci = false }: Kind = {}): Promise<Run> {
  const run = new Run(id, commit, version, ci);
  const publish = async (): Promise<unknown> => (ci ? syncWithoutLocalState(run) : (await clone(id, commit)).pushToSpanner());
  void current.run(run, publish).then(() => run.finish(null), (e) => run.finish(e));
  await run.settle();
  return run;
}
let scratches = 0;
/** The steps of `sync --no-local-state` in src/bin/codegraph.ts, in a new clone. */
async function syncWithoutLocalState(run: Run): Promise<void> {
  const dir = path.join(root, `ci-${++scratches}`);
  git(root, 'clone', '-q', path.join(root, shape), dir);
  git(dir, 'checkout', '-q', shas[shape][run.commit - 1]!);
  let cg = await CodeGraph.init(dir, { index: false });
  const store = SpannerStore.open(omniGraphConfig(GRAPH_DB));
  try {
    const hydratedAt = await readRestingEpoch(dir);
    if (hydratedAt) {
      const { queries } = cg as any;
      run.hydrating = true;
      const h = await hydrateScratchFromRemote({ queries, store, projectRoot: dir });
      run.hydrating = false;
      const synced = await cg.sync({});
      await hydrateDirtyFilesForPush({ queries, store, changedFiles: synced.changedFilePaths, wholeFiles: h.rescipped });
      try {
        await cg.pushToSpanner({ hydratedAt });
        return;
      } catch (e) {
        if (!(e instanceof GraphMovedError)) throw e;
      }
    }
    cg.destroy();
    cg = await CodeGraph.recreate(dir);
    await cg.indexAll();
    await cg.pushToSpanner();
  } finally {
    await store.close();
    cg.destroy();
  }
}
async function release(run: Run, how: 'go' | 'error' = 'go'): Promise<void> {
  const { go } = run.waiting!;
  run.waiting = null;
  go(how);
  await run.settle();
}
/** Run up to, and not including, the nth `action` from here. */
async function until(run: Run, action: string, n = 1): Promise<void> {
  for (;;) {
    if (run.ended) throw new Error(`${run.id} ended before ${action}: ${run.error?.message ?? 'done'}`);
    if (run.next === action && --n === 0) return;
    await release(run);
  }
}
async function toEnd(run: Run): Promise<Run> {
  while (!run.ended) await release(run);
  return run;
}
async function runAll(id: string, commit: number, kind?: Kind): Promise<Run> {
  return toEnd(await start(id, commit, kind));
}
async function crash(run: Run): Promise<void> { // its gate never opens again
  run.crashed = true;
  await record(run, { action: 'Crash' });
}
/** The heartbeat is older than the TTL. Heartbeats themselves are off: see TTL below. */
async function expire(run: Run): Promise<void> {
  await registry.query("UPDATE index_jobs SET heartbeat_at = now() - interval '1 day' WHERE job_id = $1", [run.handle!.jobId]);
  await record(run, { action: 'Expire' });
}

/** What PublishedIsComplete says of commit `v`. */
const complete = (v: number): object => ({
  nodes: { a: verAt('a', v), b: 1, c: verAt('c', v) }, receipt: { a: verAt('a', v), b: 1, c: verAt('c', v) }, edge: true,
});
const isComplete = (r: Remote): boolean =>
  FILES.every((f) => r.nodes[f] === verAt(f, r.head) && r.receipt[f] === verAt(f, r.head)) && r.edge;

function saveLog(name: string, folder = 'plain'): void {
  if (!TRACE_DIR || log.length === 0) return;
  fs.mkdirSync(path.join(TRACE_DIR, folder), { recursive: true });
  fs.writeFileSync(path.join(TRACE_DIR, folder, `${name}.log`), log.join('\n') + '\n');
}

describe('publish protocol on a live YugabyteDB', () => {
  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-verify-'));
    Object.assign(process.env, {
      SPANNERCG_SPANNER_BACKEND: 'yugabyte', SPANNERCG_SPANNER_ENDPOINT: OMNI_ENDPOINT,
      SPANNERCG_SPANNER_DATABASE: GRAPH_DB, SPANNERCG_REGISTRY_DATABASE: REGISTRY_DB, SPANNERCG_REGISTRY_REPO_ID: REPO,
      SPANNERCG_PUSH_FILE_SLAB: '1', // one file to a slab, as in the model
      // No heartbeat fires during a test, so only expire() makes a job stale,
      // and a frozen run wakes up without noticing how long it slept.
      SPANNERCG_JOB_TTL_MS: '3600000',
    });
    const ep = parseYugabyteEndpoint(OMNI_ENDPOINT);
    const open = async (database: string): Promise<Client> => {
      const c = new Client({ ...ep.hosts[0]!, user: ep.user, password: process.env.SPANNERCG_YUGABYTE_PASSWORD, database });
      await c.connect();
      return c;
    };
    const [g, r] = await Promise.all([SpannerStore.create(omniGraphConfig(GRAPH_DB)), RegistryStore.create(omniRegistryCoords(REGISTRY_DB))]);
    await Promise.all([g.close(), r.close()]);
    [graph, registry] = await Promise.all([open(GRAPH_DB), open(REGISTRY_DB)]);
    makeOrigin('removed');
    makeOrigin('added');
    installGates();
  });

  afterAll(async () => {
    await Promise.all([graph?.end(), registry?.end()]);
    for (const cg of clones.values()) cg.destroy();
    const g = SpannerStore.open(omniGraphConfig(GRAPH_DB));
    const r = RegistryStore.open(omniRegistryCoords(REGISTRY_DB));
    await g.dropDatabase().catch(() => undefined);
    await r.dropDatabase().catch(() => undefined);
    await Promise.all([g.close(), r.close()]);
    fs.rmSync(root, { recursive: true, force: true });
  });

  // --- what the code keeps ---

  it.each(['removed', 'added'] as const)('publishes a commit completely (c %s)', async (s) => {
    await reset(s);
    expect((await runAll('r1', 2)).error).toBeNull();
    expect(await remote()).toMatchObject({ ...complete(2), head: 2, stamp: 2, published: true });
    saveLog(`clean-${s}`);
  });

  it('heals after one crash at any step', async () => {
    for (const step of ['TakeFence', 'ToPushGraph', 'DeleteNodes', 'DeleteReceipt', 'UploadNodes', 'UploadReceipt', 'Restore', 'Stamp', 'Commit']) {
      await reset('added');
      const r1 = await start('r1', 2);
      await until(r1, step);
      await crash(r1);
      expect((await runAll('r2', 2)).error?.message, step).toMatch(/already running/);
      await expire(r1);
      expect((await runAll('r3', 2)).error, step).toBeNull();
      expect(await remote(), step).toMatchObject({ ...complete(2), head: 2, stamp: 2, published: true });
      saveLog(`crash-${step}`);
    }
  });

  it('steps over a fence that a purged registry left behind', async () => {
    await reset('removed', 2);
    expect((await runAll('r1', 2)).error).toBeNull();
    expect(await remote()).toMatchObject({ ...complete(2), fence: 3, writerEpoch: 3, published: true });
    saveLog('stale-fence', 'stale-fence');
  });

  it('a retry after a failed run restores the edges that it had removed', async () => {
    await reset('added');
    const r1 = await start('r1', 2);
    await until(r1, 'Restore');
    await release(r1, 'error');
    expect(r1.error?.message).toMatch(/connection lost/);
    expect((await runAll('r2', 2)).error).toBeNull();
    expect(await remote()).toMatchObject({ ...complete(2), head: 2, stamp: 2, published: true });
    saveLog('failed-retry');
  });

  it('a crash right after a takeover keeps the list of files to heal', async () => {
    await reset('added');
    const r1 = await start('r1', 2);
    await until(r1, 'Restore');
    await crash(r1);
    await expire(r1);
    const r2 = await start('r2', 2);
    await until(r2, 'TakeFence');
    await crash(r2);
    await expire(r2);
    expect((await runAll('r3', 2)).error).toBeNull();
    expect(await remote()).toMatchObject({ ...complete(2), head: 2, stamp: 2, published: true });
    saveLog('two-crashes');
  });

  it('rows of a file that only the crashed run had are removed', async () => {
    await reset('added');
    const r1 = await start('r1', 2);
    await until(r1, 'UploadReceipt', 2);
    await crash(r1);
    await expire(r1);
    expect((await runAll('r2', 1)).error).toBeNull();
    expect(await remote()).toMatchObject({ ...complete(1), head: 1, stamp: 1, published: true });
    saveLog('other-branch');
  });

  it('a claim just after another run commits is refused', async () => {
    await reset('added');
    const old = await start('r1', 1);
    await until(old, 'Claim');
    expect((await runAll('r2', 2)).error).toBeNull();
    expect((await remote()).head).toBe(2);
    expect((await toEnd(old)).error?.message).toMatch(/just finished/);
    expect(await remote()).toMatchObject({ ...complete(2), head: 2, published: true });
    saveLog('head-back');
  });

  it('a run that wakes up inside a slab does not write over the newer one', async () => {
    for (const step of ['DeleteNodes', 'DeleteReceipt', 'UploadNodes', 'UploadReceipt', 'Restore']) {
      await reset('added');
      const r1 = await start('r1', 2);
      await until(r1, step);
      await expire(r1);
      expect((await runAll('r2', 1)).error, step).toBeNull();
      await toEnd(r1);
      expect(r1.error?.message, step).toMatch(/newer indexing run has taken over/);
      expect(await remote(), step).toMatchObject({ ...complete(1), head: 1, stamp: 1, published: true });
      saveLog(`frozen-${step}`);
    }
  });

  it('a run that wakes up before the stamp does not mark the wrong commit', async () => {
    await reset('added');
    const r1 = await start('r1', 2);
    await until(r1, 'Stamp');
    await expire(r1);
    expect((await runAll('r2', 1)).error).toBeNull();
    await toEnd(r1);
    expect(r1.error?.message).toMatch(/newer indexing run has taken over/);
    expect(await remote()).toMatchObject({ ...complete(1), head: 1, stamp: 1, published: true });
    saveLog('frozen-stamp');
  });

  // --- two versions of Symbolspan, and `sync --no-local-state` ---

  it.each([false, true])('an upgrade writes every file again (ci %s)', async (ci) => {
    for (const s of ['removed', 'added'] as const) {
      await reset(s);
      expect((await runAll('r1', 2, { version: 2, ci })).error).toBeNull();
      expect(await remote()).toMatchObject({ ...complete(2), head: 2, stamp: 2, published: true });
      expect((await remote()).writer).toEqual({ a: 2, b: 2, c: verAt('c', 2) * 2 });
      saveLog(`upgrade-${s}-${ci}`);
    }
  });

  it('an older version in between, and the newer one again', async () => {
    await reset('added');
    for (const [id, version] of [['r1', 2], ['r2', 1], ['r3', 2]] as const) {
      expect((await runAll(id, 2, { version, ci: true })).error).toBeNull();
      expect(await remote()).toMatchObject({ ...complete(2), writer: { a: version, b: version, c: version }, published: true });
    }
    saveLog('versions-in-turn');
  });

  it('a CI sync after a failed or crashed run loses nothing', async () => {
    for (const step of ['ToPushGraph', 'DeleteReceipt', 'UploadNodes', 'Restore', 'Stamp', 'Commit']) {
      for (const ci of [false, true]) {
        await reset('added');
        const r1 = await start('r1', 2, { ci });
        await until(r1, step);
        if (ci) await release(r1, 'error');
        else { await crash(r1); await expire(r1); }
        expect((await runAll('r2', 2, { ci: true })).error, step).toBeNull();
        expect(await remote(), step).toMatchObject({ ...complete(2), head: 2, stamp: 2, published: true });
        saveLog(`ci-retry-${step}-${ci}`);
      }
    }
  });

  it('a CI sync notices that another run published after its reads', async () => {
    for (const step of ['Inventory', 'Pull', 'ReadHead', 'Claim']) {
      await reset('added');
      const r1 = await start('r1', 2, { ci: true });
      await until(r1, step);
      expect((await runAll('r2', 2, { version: 2 })).error, step).toBeNull();
      await toEnd(r1);
      if (step === 'Claim') expect(r1.error?.message).toMatch(/just finished/);
      else expect(r1.error, step).toBeNull();
      expect(await remote(), step).toMatchObject({ ...complete(2), head: 2, stamp: 2, published: true });
      saveLog(`ci-overlap-${step}`);
    }
  });

  // --- random schedules, for the trace check ---

  it(`keeps the rules of the model in ${RANDOM_RUNS} random schedules`, async () => {
    for (let seed = 1; seed <= RANDOM_RUNS; seed++) {
      let x = seed * 2654435761;
      const pick = (n: number): number => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % n; };
      const calm = seed % 4 === 0; // no trouble: some run must publish
      await reset(seed % 2 ? 'removed' : 'added');
      const runs: Run[] = [];
      let head = 1;
      for (;;) {
        const open = runs.filter((r) => !r.ended && !r.crashed);
        if (runs.length < 3 && (open.length === 0 || pick(12) === 0)) {
          runs.push(await start(`r${runs.length + 1}`, 1 + pick(2), { version: pick(2) ? 1 : 2, ci: pick(2) === 0 }));
          continue;
        }
        if (open.length === 0) break;
        const run = open[pick(open.length)]!;
        const working = run.handle !== null && !calm;
        const holder = working && (await registry.query("SELECT 1 FROM index_jobs WHERE job_id = $1 AND finished_at IS NULL AND heartbeat_at > now() - interval '1 hour'", [run.handle!.jobId])).rows.length > 0;
        const dice = pick(40);
        if (working && dice === 0) { await crash(run); if (holder) await expire(run); }
        else if (working && dice === 1) await release(run, 'error');
        else if (holder && dice < 4) await expire(run);
        else await release(run);
        const now = (await remote()).head;
        expect(now, `seed ${seed}`).toBeGreaterThanOrEqual(head);
        head = now;
      }
      const active = await registry.query("SELECT count(*)::int AS n FROM index_jobs WHERE finished_at IS NULL");
      expect(active.rows[0].n, `seed ${seed}`).toBeLessThanOrEqual(1);
      const seen = await remote();
      if (calm) expect(seen.published, `seed ${seed}`).toBe(true);
      if (seen.published) expect(isComplete(seen), `seed ${seed}: ${JSON.stringify(seen)}`).toBe(true);
      saveLog(`random-${seed}`);
    }
  });
});
