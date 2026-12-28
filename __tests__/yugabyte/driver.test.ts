/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/** The YugabyteDB and PostgreSQL driver and native queries against a live server. */

import { randomBytes } from 'crypto';
import type * as net from 'net';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createSpannerClient, type SpannerDatabase } from '../../src/db/spanner-client';
import { SpannerStore } from '../../src/db/spanner-store';
import { getYugabyteGraphDDL } from '../../src/db/yugabyte/client';
import { parseYugabyteEndpoint } from '../../src/db/yugabyte/endpoint';
import { PRIMARY_KEYS, YugabyteMutationGroup } from '../../src/db/yugabyte/mutations';
import { RegistryStore } from '../../src/registry/registry-store';
import type { Edge, Node } from '../../src/types';
import {
  BACKEND,
  FLAVOR,
  describeOmni as describeYugabyte,
  omniGraphConfig,
  omniProfile,
  omniRegistryCoords,
} from '../helpers/yugabyte-test-env';

const suffix = `${process.pid % 10000}-${Date.now() % 10000}`;
const GRAPH = `cg-it-yb-${suffix}`;
const REGISTRY = `cg-it-ybreg-${suffix}`;
const database = (name: string): SpannerDatabase =>
  createSpannerClient(omniProfile()).instance('default').database(name);

const N = 60;
const id = (i: number): string => `n${String(i).padStart(3, '0')}`;
const makeNode = (i: number, extra: Partial<Node> = {}): Node => ({
  id: id(i), kind: 'function', name: `fn${i}`, qualifiedName: `mod::fn${i}`, filePath: `f${i % 7}.ts`, language: 'typescript',
  startLine: i + 1, endLine: i + 2, startColumn: 0, endColumn: 0, updatedAt: 1, ...extra,
} as Node);

/** Deterministic sparse random graph with cycles, self loops and mixed kinds. */
function makeEdges(): Edge[] {
  let seed = 42;
  const rand = (n: number): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  return Array.from({ length: 110 }, (_, i) => ({
    source: id(rand(N)), target: id(rand(N)), kind: i % 4 === 0 ? 'extends' : 'calls', line: i, column: 0, sourceFilePath: 'f.ts',
  }) as Edge);
}

describeYugabyte(`${FLAVOR.name} driver`, () => {
  const edges = makeEdges();
  let store: SpannerStore;
  let db: SpannerDatabase;
  let registry: RegistryStore;

  beforeAll(async () => {
    process.env.SPANNERCG_NO_SEARCH_SHIM = '1'; // exercise the server-side search path
    [store, registry] = await Promise.all([
      SpannerStore.create(omniGraphConfig(GRAPH)),
      RegistryStore.create(omniRegistryCoords(REGISTRY)),
    ]);
    db = database(GRAPH);
    const nodes = Array.from({ length: N }, (_, i) => makeNode(i));
    nodes[1] = makeNode(1, { name: 'getUserById', qualifiedName: 'UserRepo::getUserById' });
    nodes[2] = makeNode(2, { name: 'parse_request_body', docstring: 'Parses the body for a router.' });
    nodes[3] = makeNode(3, { name: 'router', docstring: 'nul \0 and lone \ud800 surrogate' });
    await store.storeFileBundles([{
      nodes, edges, refs: [],
      file: { path: 'f.ts', contentHash: 'h', language: 'typescript', size: 1, modifiedAt: 1, indexedAt: 1, nodeCount: N },
    }]);
  });
  afterAll(async () => {
    delete process.env.SPANNERCG_NO_SEARCH_SHIM;
    await Promise.allSettled([db?.close(), store?.dropDatabase(), registry?.dropDatabase()]);
  });

  it('declares the same primary keys as the live schema', async () => {
    const live: Record<string, string[]> = {};
    for (const name of [GRAPH, REGISTRY]) {
      const d = database(name);
      const [rows] = await d.run({
        sql: `SELECT t.relname AS tbl, a.attname AS col FROM pg_index i
              JOIN pg_class t ON t.oid = i.indrelid JOIN pg_namespace s ON s.oid = t.relnamespace
              JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(i.indkey)
              WHERE i.indisprimary AND s.nspname = 'public' AND t.relname <> 'spannercg_schema'
              ORDER BY t.relname, array_position(i.indkey::int2[], a.attnum)`,
      });
      for (const r of rows) (live[r.tbl as string] ??= []).push(r.col as string);
      await d.close();
    }
    expect(live).toEqual(PRIMARY_KEYS);
  });

  it('stores text PostgreSQL cannot hold by substituting U+FFFD', async () => {
    expect((await store.getNodeById(id(3)))!.docstring).toBe('nul \uFFFD and lone \uFFFD surrogate');
  });

  it('finds the same closures, neighborhoods and shortest paths as a plain walk', async () => {
    const distances = (from: string, ok: (e: Edge) => boolean, dir: 'outgoing' | 'incoming' | 'both', max: number) => {
      // Fewest steps (at least one) from `from` to each node; the start counts when a cycle returns to it.
      const dist = new Map<string, number>();
      let frontier = new Set([from]);
      for (let d = 1; d <= max; d++) {
        const next = new Set<string>();
        for (const e of edges.filter(ok)) {
          if (dir !== 'incoming' && frontier.has(e.source)) next.add(e.target);
          if (dir !== 'outgoing' && frontier.has(e.target)) next.add(e.source);
        }
        frontier = new Set([...next].filter((n) => !dist.has(n)));
        for (const n of frontier) dist.set(n, d);
      }
      return dist;
    };
    const calls = (e: Edge): boolean => e.kind === 'calls';
    const all = Array.from({ length: N }, (_, i) => id(i));
    const starts = all.filter((_, i) => i % 6 === 0);
    let paths = 0;
    const witnesses = await store.gqlFlowWitnessesMulti(starts, all);
    for (const start of starts) {
      for (const dir of ['outgoing', 'incoming'] as const) {
        const got = await store.gqlDirectedClosureIds(start, dir, ['calls'], 3);
        expect(got.sort()).toEqual([...distances(start, calls, dir, 3).keys()].sort());
      }
      const near = distances(start, () => true, 'both', 2);
      near.delete(start);
      expect((await store.gqlNeighborhoodIds(start)).sort()).toEqual([...near.keys()].sort());

      const expected = distances(start, calls, 'outgoing', 7);
      expected.delete(start);
      const got = witnesses.get(start)!;
      expect(new Map(got.map((w) => [w.sink, w.hops]))).toEqual(expected);
      expect(await store.gqlFlowWitnesses(start, all)).toEqual(got);
      for (const w of got) {
        paths++;
        expect(w.pathIds).toHaveLength(w.hops + 1);
        expect([w.pathIds[0], w.pathIds.at(-1)]).toEqual([start, w.sink]);
        w.pathIds.slice(1).forEach((to, i) =>
          expect(edges.some((e) => calls(e) && e.source === w.pathIds[i] && e.target === to)).toBe(true));
      }
    }
    expect(paths).toBeGreaterThan(50);
  });

  it('searches on the server: several terms, split tokens, substrings, filters', async () => {
    const names = async (q: string, opts = {}): Promise<string[]> =>
      (await store.searchNodes(q, opts)).map((r) => r.node.name);
    expect((await names('getUserById'))[0]).toBe('getUserById');
    expect((await names('UserBy'))).toContain('getUserById');
    expect((await names('parse_request_body'))[0]).toBe('parse_request_body');
    const both = await names('router body');
    expect(both[0]).toBe('router'); // a name match outranks a docstring match
    expect(both).toContain('parse_request_body');
    expect(await names('router', { kinds: ['class'] })).toEqual([]);
    const multi = await store.searchNodesMulti(['router', 'getUserById']);
    expect(multi.get('getUserById')![0]!.node.name).toBe('getUserById');
    const plan = await db.runTransactionAsync(async (txn) => {
      // PostgreSQL would rather read a table this small from end to end.
      await txn.run({ sql: 'SET LOCAL enable_seqscan = off' });
      return txn.run({ sql: "EXPLAIN SELECT id FROM nodes WHERE search_tsv @@ 'router'::tsquery" });
    });
    expect(JSON.stringify(plan)).toContain('nodes_search');
  });

  // Not runIf: the CI gate counts a skipped test as a failure.
  if (BACKEND === 'yugabyte') {
    it('caps the bytes nodes send each other per batch of rows', async () => {
      const [rows] = await db.run({ sql: "SELECT current_setting('yb_fetch_size_limit') AS size" });
      expect(rows[0]!.size).toBe('4MB');
    });
  } else {
    it('indexes the longest names, which a PostgreSQL B-tree would refuse', async () => {
      // Random, because PostgreSQL compresses index entries before checking their size.
      const long = (bytes: number): string => randomBytes(bytes / 2).toString('hex');
      const node = makeNode(900, { name: long(4000), qualifiedName: long(8000), filePath: 'long.ts' });
      await store.storeFileBundles([{
        nodes: [node], edges: [], refs: [],
        file: { path: 'long.ts', contentHash: 'h', language: 'typescript', size: 1, modifiedAt: 1, indexedAt: 1, nodeCount: 1 },
      }]);
      expect((await store.getNodesByQualifiedNameExact(node.qualifiedName.slice(0, 4000))).map((n) => n.id)).toEqual([node.id]);

      await registry.ensureRepo('long', { graphDatabase: 'g' });
      const symbol = {
        repo_id: 'long', file_path: 'f.ts', symbol_hash: Buffer.alloc(32, 7), symbol_norm: long(40_000), node_id: node.id,
      };
      const reg = database(REGISTRY);
      await reg.table('symbol_defs').insert({ ...symbol, symbol_full: 's' });
      await reg.table('symbol_refs').insert({ ...symbol, edge_kind: 'calls', occ_count: 1 });
      await reg.close();
    });

    it('sorts by byte and lower-cases other alphabets, whatever the server defaults to', async () => {
      const [rows] = await db.run({
        // UNNEST is taken by the GoogleSQL translation.
        sql: `SELECT string_agg(s, '' ORDER BY s) AS sorted, lower('ÄΩ') AS lowered
              FROM regexp_split_to_table('a B _ é', ' ') AS s`,
      });
      expect(rows[0]).toEqual({ sorted: 'B_aé', lowered: 'äω' });
    });
  }

  it('isolates a bad row in a batch: the rest commit and it is named', async () => {
    const groups = Array.from({ length: 300 }, (_, i) => {
      const g = new YugabyteMutationGroup();
      g.upsert('project_metadata', { key: `b${i}`, value: i === 137 ? null : 'v', updated_at: 1 });
      return g;
    });
    const failed: number[] = [];
    let ok = 0;
    for await (const r of db.batchWriteAtLeastOnce(groups) as unknown as AsyncIterable<{ indexes: number[]; status: { code: number } }>) {
      if (r.status.code === 0) ok += r.indexes.length;
      else failed.push(...r.indexes);
    }
    expect({ ok, failed }).toEqual({ ok: 299, failed: [137] });
    const [rows] = await db.run({ sql: "SELECT COUNT(*) AS n FROM project_metadata WHERE key LIKE 'b%'" });
    expect(rows[0]!.n).toBe(299);
  });

  it('buffers transaction writes until commit and discards them without one', async () => {
    const seen = await db.runTransactionAsync(async (txn) => {
      txn.upsert('project_metadata', { key: 'tx', value: '1', updated_at: 1 });
      const [rows] = await txn.run({ sql: "SELECT value FROM project_metadata WHERE key = 'tx'" });
      return rows.length;
    });
    expect(seen).toBe(0);
    expect(await store.getMetadata('tx')).toBeNull();
    await expect(db.table('project_metadata').update({ key: 'absent', value: '1' })).rejects.toMatchObject({ code: 5 });
    await db.table('project_metadata').insert({ key: 'once', value: '1', updated_at: 1 });
    await expect(db.table('project_metadata').insert({ key: 'once', value: '2', updated_at: 1 })).rejects.toMatchObject({ code: 6 });
  });

  it('serializes racing compare-and-set writers', async () => {
    await store.setMetadata('counter', '0');
    const stores = Array.from({ length: 6 }, () => SpannerStore.open(omniGraphConfig(GRAPH)));
    try {
      for (let round = 1; round <= 5; round++) {
        const won = await Promise.all(
          stores.map((s) => s.casMetadata('counter', String(round), (cur) => Number(cur) < round))
        );
        expect(won.filter(Boolean)).toHaveLength(1);
      }
      await Promise.all(stores.map((s) =>
        (s as unknown as { db: SpannerDatabase }).db.runTransactionAsync(async (txn) => {
          const [rows] = await txn.run({ sql: "SELECT value FROM project_metadata WHERE key = 'counter'" });
          txn.update('project_metadata', { key: 'counter', value: String(Number(rows[0]!.value) + 1) });
          await txn.commit();
        })));
      expect(await store.getMetadata('counter')).toBe('11');
    } finally {
      await Promise.all(stores.map((s) => s.close()));
    }
  });

  it('streams, and survives a reader that stops early or a killed connection', async () => {
    const big = 'SELECT g AS n FROM generate_series(1, 5000) AS g';
    let count = 0;
    for await (const row of db.runStream({ sql: big }) as unknown as AsyncIterable<{ n: number }>) {
      expect(row.n).toBe(++count);
      if (count === 10) break;
    }
    count = 0;
    for await (const _ of db.runStream({ sql: big })) count++;
    expect(count).toBe(5000);
    const bad = db.runStream({ sql: 'SELECT * FROM missing_table' });
    await expect((async () => { for await (const _ of bad); })()).rejects.toMatchObject({ code: 5 });

    // A connection lost under a stream: repeated if nothing was delivered yet, an error if so.
    const loseAfter = async (rows: number): Promise<number> => {
      let n = 0;
      const lose = (): void => {
        const pool = (db as unknown as { pool: { _clients: Array<{ connection: { stream: net.Socket } }> } }).pool;
        for (const c of pool._clients) c.connection.stream.destroy(new Error('Connection terminated'));
      };
      const timer = rows === 0 ? setTimeout(lose, 300) : undefined;
      const sql = rows === 0 ? 'SELECT 1 AS n FROM (SELECT pg_sleep(1)) AS s' : big;
      for await (const _ of db.runStream({ sql })) if (++n === rows) lose();
      clearTimeout(timer);
      return n;
    };
    expect(await loseAfter(0)).toBe(1);
    await expect(loseAfter(10)).rejects.toMatchObject({ code: 14 });

    // Another session terminates every idle pooled connection; the next read reconnects.
    const other = database(GRAPH);
    await other.run({
      sql: `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
            WHERE datname = @d AND application_name = 'symbolspan' AND pid <> pg_backend_pid()`,
      params: { d: GRAPH },
    });
    await other.close();
    expect(await store.getMetadata('counter')).toBe('11');
  });

  it('waits for a connection slot instead of failing when the node is full', async () => {
    // Role changes touch every database's catalog, so they can conflict with other suites.
    const ddl = (sql: string): Promise<unknown> => vi.waitFor(
      () => (db as unknown as { updateSchema(statements: string[]): Promise<unknown> }).updateSchema([sql]),
      { timeout: 20_000, interval: 250 },
    );
    const role = `cg_it_slots_${suffix.replace('-', '_')}`;
    const { hosts: [host], sslMode } = parseYugabyteEndpoint(omniProfile().endpoint, FLAVOR);
    const connect = (): SpannerDatabase =>
      createSpannerClient(omniProfile(`postgresql://${role}@${host!.host}:${host!.port}/${FLAVOR.defaultAdminDatabase}?sslmode=${sslMode}`))
        .instance('default').database(GRAPH);
    const [holder, waiter] = [connect(), connect()];
    const password = process.env[FLAVOR.passwordVariable] || process.env.PGPASSWORD;
    await ddl(`CREATE ROLE ${role} LOGIN CONNECTION LIMIT 1${password ? ` PASSWORD '${password}'` : ''}`);
    try {
      let release!: () => void;
      const held = new Promise<void>((r) => { release = r; });
      let holding!: () => void;
      const taken = new Promise<void>((r) => { holding = r; });
      const transaction = holder.runTransactionAsync(async (txn) => {
        await txn.run({ sql: 'SELECT 1 AS one' });
        holding();
        await held;
      });
      await taken;
      let done = false;
      const waiting = waiter.run({ sql: 'SELECT 1 AS one' }).then((r) => { done = true; return r; });
      await new Promise((r) => setTimeout(r, 1500));
      expect(done).toBe(false);
      release();
      await transaction;
      await holder.close();
      expect(await waiting).toEqual([[{ one: 1 }]]);
    } finally {
      await Promise.allSettled([holder.close(), waiter.close()]);
      await ddl(`DROP ROLE ${role}`);
    }
  });

  it('completes a half-created database, tolerates racing creators, and reports a finished one', async () => {
    const name = `cg-it-ybhalf-${suffix}`;
    const half = database(name);
    try {
      // What a crash part-way through create() leaves: some tables, no marker.
      const ddl = getYugabyteGraphDDL(BACKEND);
      const admin = createSpannerClient(omniProfile()).instance('default').database(FLAVOR.defaultAdminDatabase) as unknown as {
        updateSchema(s: string[]): Promise<unknown>; close(): Promise<void>;
      };
      await admin.updateSchema([`CREATE DATABASE "${name}"${BACKEND === 'yugabyte' ? ' WITH COLOCATION = true' : ''}`]);
      await admin.close();
      await (half as unknown as { updateSchema(s: string[]): Promise<unknown> }).updateSchema(ddl.slice(0, 3));
      const racers = [database(name), database(name), database(name)];
      const results = await Promise.allSettled(racers.map((d) => d.create({ schema: ddl })));
      for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 6 });
      expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
      await expect(half.create({ schema: ddl })).rejects.toMatchObject({ code: 6 });
      const [rows] = await half.run({ sql: 'SELECT COUNT(*) AS n FROM edges' });
      expect(rows[0]!.n).toBe(0);
      const [broken] = await half.run({ sql: 'SELECT indexrelid FROM pg_index WHERE NOT indisvalid' });
      expect(broken).toEqual([]);
      await Promise.all(racers.map((d) => d.close()));
    } finally {
      await half.delete();
    }
    expect(await half.exists!()).toEqual([false]);
    await expect(half.run({ sql: 'SELECT 1 AS one' })).rejects.toMatchObject({ code: 5 });
    await expect(half.delete()).rejects.toMatchObject({ code: 5 });
    await half.close();
  });

  // YugabyteDB loses this flag when a role changes while the schema is created.
  it('repairs foreign keys that the server created but does not run', async () => {
    const name = `cg-it-ybfk-${suffix}`;
    const fresh = database(name);
    try {
      const ddl = getYugabyteGraphDDL(BACKEND);
      await fresh.create({ schema: ddl });
      const setting = BACKEND === 'yugabyte' ? 'yb_non_ddl_txn_for_sys_tables_allowed' : 'allow_system_table_mods';
      await (fresh as unknown as { updateSchema(s: string[]): Promise<unknown> }).updateSchema([
        `SET ${setting} = on`,
        "UPDATE pg_class SET relhastriggers = false WHERE relname IN ('nodes', 'files')",
        `RESET ${setting}`,
        'DELETE FROM spannercg_schema',
      ]);
      await fresh.create({ schema: ddl });
      const [idle] = await fresh.run({
        sql: "SELECT relname FROM pg_class WHERE relname IN ('nodes', 'files', 'edges', 'file_contents') AND NOT relhastriggers",
      });
      expect(idle).toEqual([]);

      const s = SpannerStore.open(omniGraphConfig(name));
      await s.storeFileBundles([{
        nodes: [makeNode(0), makeNode(1)], refs: [],
        edges: [{ source: id(0), target: id(1), kind: 'calls', line: 1, column: 0, sourceFilePath: 'f0.ts' } as Edge],
        file: { path: 'f0.ts', contentHash: 'h', language: 'typescript', size: 1, modifiedAt: 1, indexedAt: 1, nodeCount: 2 },
      }]);
      await s.deleteFiles(['f0.ts']);
      await s.close();
      const [rows] = await fresh.run({ sql: 'SELECT COUNT(*) AS n FROM edges' });
      expect(rows[0]!.n).toBe(0);
    } finally {
      await fresh.delete();
    }
  });

  it('expires jobs older than 90 days when the registry is opened for writing', async () => {
    await registry.ensureRepo('r', { graphDatabase: 'g' });
    const reg = database(REGISTRY);
    for (const [job, days] of [['old', 91], ['new', 89]] as const) {
      await reg.table('index_jobs').insert({
        repo_id: 'r', job_id: job, epoch: 1, kind: 'index', target_sha: '', state: 'DONE',
        created_at: new Date(Date.now() - days * 86_400_000).toISOString(),
      });
      await reg.table('job_events').insert({ repo_id: 'r', job_id: job, seq: 1, at_time: 'spanner.commit_timestamp()', to_state: 'DONE' });
    }
    await (await RegistryStore.openOrCreate(omniRegistryCoords(REGISTRY))).close();
    expect((await registry.listRecentJobs('r')).map((j) => j.job_id)).toEqual(['new']);
    expect(await registry.getJobEvents('r', 'old')).toEqual([]);
    const [event] = await registry.getJobEvents('r', 'new');
    expect(Math.abs(Date.now() - Date.parse(event!.at_time))).toBeLessThan(60_000);
    await reg.close();
  });
});
