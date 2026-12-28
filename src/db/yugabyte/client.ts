/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * YugabyteDB and PostgreSQL implementation of the structural client interface
 * in ../spanner-client.ts, over node-postgres. The stores run on it unchanged,
 * except for the queries in ./queries.ts. ./flavor.ts lists how the two differ.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { Socket } from 'net';
import { Readable } from 'stream';
import type { ClientConfig, Pool as PgPool, PoolClient, PoolConfig, QueryConfig } from 'pg';
import type {
  SpannerClient,
  SpannerDatabase,
  SpannerInstance,
  SpannerModule,
  SpannerMutationGroup,
  SpannerRwTransaction,
} from '../spanner-client';
import { WriterFencedError, holdsFence, type WriteFence } from '../write-fence';
import { parseYugabyteEndpoint, type ParsedYugabyteEndpoint, type YugabyteHost } from './endpoint';
import { bindParams, compileQuery } from './dialect';
import { POSTGRES, ysqlFlavor, type YsqlBackend, type YsqlFlavor } from './flavor';
import { HostPicker } from './hosts';
import { watchNode } from './watch';
import { GRPC, TOO_MANY_CONNECTIONS, breaksConnection, toYugabyteError, type YugabyteError } from './errors';
import {
  asArray,
  buildStatements,
  deleteMutation,
  missingRowError,
  YugabyteMutationGroup,
  type Mutation,
  type Row,
} from './mutations';

type RunRequest = Parameters<SpannerDatabase['run']>[0];
type Queryable = Pick<PoolClient, 'query'>;

/** Bumped when a schema.*.sql file changes in a way existing databases lack. */
export const YUGABYTE_SCHEMA_VERSION = 1;
/** DROP DATABASE ... WITH (FORCE) needs 13, and 14 is the oldest version tested. */
const MIN_POSTGRES_MAJOR = 14;

const CONNECT_TIMEOUT_MS = 10_000;
/** Shorter when there is another node to try. */
const FAILOVER_CONNECT_TIMEOUT_MS = 3_000;
const DEFAULT_TIMEOUT_MS = 120_000;
/** A process that freezes inside a transaction keeps its locks until this ends
 *  it. Well under the job TTL, so a newer run never waits for a stalled one. */
const IDLE_IN_TRANSACTION_MS = 60_000;
/** Total time a contended read-write transaction keeps retrying. */
const TRANSACTION_RETRY_MS = 60_000;
/** Mutation groups committed together. Smaller costs round trips, larger
 *  costs more redone work when one conflicts. */
const GROUPS_PER_COMMIT = 1000;
/** How long to wait for a connection slot when every node is full. */
const SLOT_WAIT_MS = 30_000;
/** Cap on one batch of rows sent between nodes. */
const FETCH_BYTES = 4 * 1024 * 1024;
/** Repeats of work known not to have committed, after a conflict or lost connection. */
const MAX_RETRIES = 5;

function loadPg(): typeof import('pg') {
  // Lazy, like the Spanner client: other backends never load it.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('pg') as typeof import('pg');
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt: number): Promise<void> => sleep(Math.min(1000, 10 * 2 ** attempt) * (0.5 + Math.random() / 2));
const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** Same row shapes as Spanner's JSON mode: numbers, ISO timestamps, base64 bytes. */
function getTypeParser(oid: number, format?: string): (value: string) => unknown {
  switch (oid) {
    case 20: // int8
    case 1700: // numeric
      return Number;
    case 1184: // timestamptz
      return (v) => new Date(v).toISOString();
    case 17: // bytea
      return (v) => Buffer.from(v.slice(2), 'hex').toString('base64');
    default:
      return loadPg().types.getTypeParser(oid, format as 'text') as (value: string) => unknown;
  }
}

function sslConfig(ep: ParsedYugabyteEndpoint): PoolConfig['ssl'] {
  if (ep.sslMode === 'disable') return false;
  const ca = ep.sslRootCert ? fs.readFileSync(ep.sslRootCert, 'utf8') : undefined;
  return {
    ...(ca ? { ca } : {}),
    rejectUnauthorized: ep.sslMode !== 'require',
    ...(ep.sslMode === 'verify-ca' ? { checkServerIdentity: () => undefined } : {}),
  };
}

function poolSize(flavor: YsqlFlavor): number {
  const n = Math.trunc(Number(process.env[flavor.poolSizeVariable] ?? 8));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 64) : 8;
}

/** What openPool's connections carry beyond a plain client. */
interface OnNode {
  readonly node: YugabyteHost;
}

/** A pool whose connections are spread over the cluster's nodes. */
function openPool(
  flavor: YsqlFlavor, ep: ParsedYugabyteEndpoint, nodes: HostPicker, database: string, max: number
): PgPool {
  const pg = loadPg();
  class NodeClient extends pg.Client implements OnNode {
    readonly node: YugabyteHost;
    constructor(config?: ClientConfig) {
      const node = nodes.pick();
      super({
        ...config,
        ...node,
        // The pool makes this non-enumerable, so the spread leaves it out.
        password: config?.password,
        // Set here rather than on the pool, whose limit also counts time spent
        // queueing for a free connection: a push queues far more work than it
        // has connections, and waiting for its turn is not a failure.
        connectionTimeoutMillis: nodes.size > 1 ? FAILOVER_CONNECT_TIMEOUT_MS : CONNECT_TIMEOUT_MS,
      });
      this.node = node;
      // The pool always connects with a callback.
      const connect = this.connect.bind(this) as (done: (err: Error | null) => void) => void;
      this.connect = ((done: (err: Error | null) => void) =>
        connect((err) => {
          // Wrapped here, where the flavor is known: a login error names its variables.
          const wrapped = err && toYugabyteError(err, flavor);
          if (!wrapped) nodes.connected(node);
          else if (wrapped.code === GRPC.UNAVAILABLE) nodes.failed(node);
          done(wrapped);
        })) as typeof this.connect;
    }
  }
  const pool = new pg.Pool({
    Client: NodeClient as unknown as PoolConfig['Client'],
    user: ep.user,
    // undefined falls through to node-postgres: PGPASSWORD, then ~/.pgpass.
    password: process.env[flavor.passwordVariable] || undefined,
    database,
    ssl: sslConfig(ep),
    max,
    application_name: 'symbolspan',
    // YugabyteDB nodes answer each other in batches of 1024 rows whatever their
    // size. A batch of large source files can exceed the receiving node's buffer
    // limit, and is then dropped without an error: the query never returns.
    options: flavor === POSTGRES ? undefined : `-c yb_fetch_size_limit=${FETCH_BYTES}`,
    statement_timeout: DEFAULT_TIMEOUT_MS,
    idle_in_transaction_session_timeout: IDLE_IN_TRANSACTION_MS,
    idleTimeoutMillis: 10_000,
    // Notice a node that vanished without closing its connections.
    keepAlive: true,
    keepAliveInitialDelayMillis: 5_000,
    allowExitOnIdle: true, // an idle pool must not keep the CLI alive
    types: { getTypeParser } as PoolConfig['types'],
  });
  // An idle connection dropped by the server is replaced on next use.
  pool.on('error', () => undefined);
  return pool;
}

/** Drop `client` if its node stops answering, which fails the query in flight. */
function watchClient(client: PoolClient, nodes: HostPicker): () => void {
  const { node, connection } = client as unknown as OnNode & { connection: { stream: Socket } };
  return watchNode(node, () => {
    nodes.failed(node);
    connection.stream.destroy(new Error(`Connection terminated: ${node.host}:${node.port} stopped answering`));
  });
}

/**
 * Take a connection, trying each node before giving up. A node whose slots are
 * all taken is busy, not down: slots free up as other processes finish, so wait.
 */
async function acquire(pool: PgPool, nodes: HostPicker): Promise<PoolClient> {
  const deadline = Date.now() + SLOT_WAIT_MS;
  let unreachable = 0;
  for (let full = 0; ; ) {
    try {
      return await pool.connect();
    } catch (err) {
      const wrapped = toYugabyteError(err);
      if (wrapped.sqlState === TOO_MANY_CONNECTIONS && Date.now() < deadline) {
        // The next attempt goes to another node, so only pause once all are full.
        if (++full % nodes.size === 0) await sleep(250 + Math.random() * 750);
        continue;
      }
      if (wrapped.code !== GRPC.UNAVAILABLE) throw wrapped;
      if (++unreachable >= nodes.size) throw Object.assign(wrapped, { unreachable: true });
    }
  }
}

async function withConnection<T>(pool: PgPool, nodes: HostPicker, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await acquire(pool, nodes);
  let broken = false;
  // Without a listener, a connection lost while checked out is an uncaught 'error' event.
  const onError = (): void => { broken = true; };
  client.on('error', onError);
  const unwatch = watchClient(client, nodes);
  try {
    return await fn(client);
  } catch (err) {
    const wrapped = toYugabyteError(err);
    broken ||= breaksConnection(wrapped);
    throw wrapped;
  } finally {
    unwatch();
    client.removeListener('error', onError);
    client.release(broken);
  }
}

async function runCompiled(on: Queryable, req: RunRequest): Promise<Row[]> {
  const compiled = compileQuery(req.sql);
  const res = await on.query({
    text: compiled.text,
    values: bindParams(compiled, req.params, req.sql),
    // Client-side guard for a dead socket; statement_timeout covers the server.
    query_timeout: (req.gaxOptions?.timeout ?? DEFAULT_TIMEOUT_MS) + 1000,
  } as QueryConfig);
  return res.rows as Row[];
}

/** Read the fence and keep its row locked until the transaction ends. */
async function lockFence(on: Queryable, fence: WriteFence): Promise<boolean> {
  const compiled = compileQuery(fence.sql);
  const res = await on.query(`${compiled.text} FOR SHARE`, bindParams(compiled, fence.params, fence.sql));
  return holdsFence(fence, res.rows as Row[]);
}

async function applyMutations(on: Queryable, mutations: readonly Mutation[], coalesce: boolean): Promise<void> {
  for (const s of buildStatements(mutations, { coalesce })) {
    const res = await on.query(s.text, s.values);
    if (s.expectRows !== undefined && res.rowCount !== s.expectRows) throw missingRowError(s.table);
  }
}

/**
 * Read-write transaction with Spanner's contract: mutations are buffered and
 * sent at commit(), so reads never see them, and returning without commit()
 * discards them.
 */
class YugabyteTransaction implements SpannerRwTransaction {
  private readonly buffered: Mutation[] = [];
  /** Set once COMMIT is sent: from then on a lost connection leaves the outcome unknown. */
  committing = false;
  committed = false;

  constructor(private readonly client: PoolClient) {}

  async run(query: Parameters<SpannerRwTransaction['run']>[0]): Promise<[Row[]]> {
    return [await runCompiled(this.client, query)];
  }
  insert(table: string, rows: Row | Row[]): void {
    this.buffered.push({ kind: 'insert', table, rows: asArray(rows) });
  }
  update(table: string, rows: Row | Row[]): void {
    this.buffered.push({ kind: 'update', table, rows: asArray(rows) });
  }
  upsert(table: string, rows: Row | Row[]): void {
    this.buffered.push({ kind: 'upsert', table, rows: asArray(rows) });
  }
  deleteRows(table: string, keys: Array<string | Array<string | number | Buffer>>): void {
    this.buffered.push(deleteMutation(table, keys));
  }
  async commit(): Promise<void> {
    await applyMutations(this.client, this.buffered, false);
    this.committing = true;
    await this.client.query('COMMIT');
    this.committed = true;
  }
  end(): void {
    /* the transaction is rolled back when the callback returns */
  }
}

class YugabyteDatabase implements SpannerDatabase {
  readonly formattedName_: string;
  private pool: PgPool | null = null;

  constructor(
    private readonly flavor: YsqlFlavor,
    private readonly endpoint: ParsedYugabyteEndpoint,
    private readonly nodes: HostPicker,
    private readonly name: string
  ) {
    this.formattedName_ = name;
  }

  private getPool(): PgPool {
    return (this.pool ??= openPool(this.flavor, this.endpoint, this.nodes, this.name, poolSize(this.flavor)));
  }

  /** Run on the maintenance database: CREATE/DROP DATABASE cannot run on the target. */
  private async admin<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const pool = openPool(this.flavor, this.endpoint, this.nodes, this.endpoint.adminDatabase, 1);
    try {
      return await withConnection(pool, this.nodes, fn);
    } finally {
      await pool.end().catch(() => undefined);
    }
  }

  async run(query: RunRequest): Promise<[Row[]]> {
    for (let attempt = 0; ; attempt++) {
      try {
        return [await withConnection(this.getPool(), this.nodes, (c) => runCompiled(c, query))];
      } catch (err) {
        // Reads are safe to repeat after a conflict or a lost connection.
        if (!worthRetrying(err as YugabyteError, attempt)) throw err;
        await backoff(attempt);
      }
    }
  }

  runStream(query: RunRequest): NodeJS.ReadableStream & { destroy(error?: Error): void } {
    const pool = this.getPool();
    const { nodes } = this;
    async function* rows(): AsyncGenerator<Row> {
      const compiled = compileQuery(query.sql);
      const values = bindParams(compiled, query.params, query.sql);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const QueryStream = require('pg-query-stream') as typeof import('pg-query-stream');
      for (let attempt = 0; ; attempt++) {
        let delivered = false;
        let client: PoolClient | null = null;
        let unwatch: (() => void) | undefined;
        let finished = false;
        try {
          client = await acquire(pool, nodes);
          let stream: Readable | undefined;
          // Not left to the cursor: it drops an error that arrives between the
          // last row and the server's final reply, and the read never ends.
          client.on('error', (err) => stream?.destroy(err));
          unwatch = watchClient(client, nodes);
          stream = client.query(
            new QueryStream(compiled.text, values, { batchSize: 1000, types: { getTypeParser } as never })
          );
          // By default it waits for the server to acknowledge a close, which a lost
          // connection never does. Unfinished connections are discarded below.
          stream._destroy = (err, done) => done(err);
          for await (const row of stream) {
            delivered = true;
            yield row as Row;
          }
          finished = true;
          return;
        } catch (err) {
          const wrapped = toYugabyteError(err);
          if (delivered || !worthRetrying(wrapped, attempt)) throw wrapped;
          await backoff(attempt);
        } finally {
          unwatch?.();
          client?.removeAllListeners('error');
          // A half-read cursor leaves the connection mid-protocol: discard it.
          client?.release(!finished);
        }
      }
    }
    return Readable.from(rows(), { objectMode: true });
  }

  async runTransactionAsync<T>(fn: (txn: SpannerRwTransaction) => Promise<T>, idempotent = false): Promise<T> {
    const deadline = Date.now() + TRANSACTION_RETRY_MS;
    for (let attempt = 0; ; attempt++) {
      let maybeCommitted = false;
      try {
        return await withConnection(this.getPool(), this.nodes, async (client) => {
          await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
          const txn = new YugabyteTransaction(client);
          try {
            const result = await fn(txn);
            if (!txn.committed) await client.query('ROLLBACK');
            return result;
          } catch (err) {
            maybeCommitted = txn.committing && !idempotent;
            if (!txn.committed) await client.query('ROLLBACK').catch(() => undefined);
            throw err;
          }
        });
      } catch (err) {
        const { code } = err as YugabyteError;
        // A conflict always rolls back. A lost connection does too, unless COMMIT was already sent.
        const retry = code === GRPC.ABORTED
          ? Date.now() < deadline
          : !maybeCommitted && worthRetrying(err as YugabyteError, attempt);
        if (!retry) throw err;
        await backoff(attempt);
      }
    }
  }

  table(name: string): ReturnType<SpannerDatabase['table']> {
    const write = (kind: 'insert' | 'update' | 'upsert') => (rows: Row | Row[]): Promise<unknown> =>
      this.runTransactionAsync(async (txn) => {
        txn[kind](name, rows);
        await txn.commit();
      }, kind !== 'insert');
    return { insert: write('insert'), update: write('update'), upsert: write('upsert') };
  }

  /**
   * Groups are independent, so many share one transaction. If a transaction
   * fails because of a row in it, it is split until the bad group is alone:
   * the caller still learns exactly which group failed, and the rest land.
   */
  batchWriteAtLeastOnce(groups: SpannerMutationGroup[]): NodeJS.ReadableStream {
    return this.writeGroups(groups, null);
  }

  batchWriteFenced(groups: SpannerMutationGroup[], fence: WriteFence): NodeJS.ReadableStream {
    return this.writeGroups(groups, fence);
  }

  private writeGroups(groups: SpannerMutationGroup[], fence: WriteFence | null): NodeJS.ReadableStream {
    const pool = this.getPool();
    const { nodes } = this;
    type Response = { indexes: number[]; status: { code: number; message?: string } };
    async function* apply(from: number, to: number): AsyncGenerator<Response> {
      const indexes = Array.from({ length: to - from }, (_, i) => from + i);
      const mutations = (groups.slice(from, to) as YugabyteMutationGroup[]).flatMap((g) => g.mutations);
      let failure: YugabyteError | null = null;
      let fenced = false;
      for (let attempt = 0; ; attempt++) {
        try {
          await withConnection(pool, nodes, async (client) => {
            await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
            try {
              if (fence && !(await lockFence(client, fence))) {
                fenced = true;
                await client.query('ROLLBACK');
                return;
              }
              // Within a single group the caller's statement order is kept.
              await applyMutations(client, mutations, to - from > 1);
              await client.query('COMMIT');
            } catch (err) {
              await client.query('ROLLBACK').catch(() => undefined);
              throw err;
            }
          });
          failure = null;
        } catch (err) {
          failure = err as YugabyteError;
          if (failure.code === GRPC.ABORTED && attempt < 5) {
            await backoff(attempt);
            continue;
          }
        }
        break;
      }
      if (fenced) throw new WriterFencedError();
      if (!failure) {
        yield { indexes, status: { code: 0 } };
      } else if (to - from > 1 && isRowError(failure)) {
        const mid = from + ((to - from) >> 1);
        yield* apply(from, mid);
        yield* apply(mid, to);
      } else if (failure.code === GRPC.UNAVAILABLE) {
        throw failure; // the caller retries every unacknowledged group
      } else {
        yield { indexes, status: { code: failure.code, message: failure.message } };
      }
    }
    async function* all(): AsyncGenerator<Response> {
      for (let i = 0; i < groups.length; i += GROUPS_PER_COMMIT) {
        yield* apply(i, Math.min(groups.length, i + GROUPS_PER_COMMIT));
      }
    }
    return Readable.from(all(), { objectMode: true });
  }

  async exists(): Promise<[boolean]> {
    return this.admin(async (c) => {
      const res = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [this.name]);
      return [res.rows.length > 0] as [boolean];
    });
  }

  /** True once the whole schema has been applied (the marker is written last). */
  private async schemaComplete(): Promise<boolean> {
    try {
      const [rows] = await this.run({ sql: 'SELECT version FROM spannercg_schema' });
      return rows.length > 0;
    } catch (err) {
      if ((err as YugabyteError).sqlState === '42P01') return false;
      throw err;
    }
  }

  /**
   * CREATE DATABASE plus schema. DDL is not atomic across the two, so every
   * statement is idempotent and a marker row goes in last: a database left
   * half-built by a crash, or being built by another process right now, is
   * completed. A finished one is ALREADY_EXISTS, as on Spanner.
   */
  async create(options?: { schema?: string[] }): Promise<[unknown, { promise(): Promise<unknown> }]> {
    try {
      await this.retryDdl(() => this.admin((c) => this.createDatabase(c)));
    } catch (err) {
      if ((err as YugabyteError).code !== GRPC.ALREADY_EXISTS) throw err;
      if (await this.schemaComplete()) throw err;
    }
    await this.retryDdl(async () => {
      if (await this.schemaComplete()) return;
      await this.updateSchema([
        ...(options?.schema ?? []),
        'CREATE TABLE IF NOT EXISTS spannercg_schema (version int8 PRIMARY KEY)',
      ]);
      await this.enableForeignKeys();
      await this.updateSchema([
        `INSERT INTO spannercg_schema VALUES (${YUGABYTE_SCHEMA_VERSION}) ON CONFLICT DO NOTHING`,
      ]);
    });
    return [this, { promise: async () => undefined }];
  }

  /**
   * YugabyteDB can lose the "has triggers" flag of a table when a role or
   * another database-wide object changes while the schema is created. Its
   * foreign keys then exist but do nothing, for good: deleting a node leaves
   * its edges behind. Adding the key again sets the flag.
   */
  private async enableForeignKeys(): Promise<void> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const [idle] = await this.run({
        sql: `SELECT k.conrelid::regclass::text AS tbl, quote_ident(k.conname) AS name, pg_get_constraintdef(k.oid) AS def
              FROM pg_constraint k
              WHERE k.contype = 'f' AND EXISTS (
                SELECT 1 FROM pg_class c WHERE c.oid IN (k.conrelid, k.confrelid) AND NOT c.relhastriggers)`,
      });
      if (idle.length === 0) return;
      await this.updateSchema((idle as Array<{ tbl: string; name: string; def: string }>).map(
        // One statement, so that a racing creator never sees the table without its key.
        (k) => `ALTER TABLE ${k.tbl} DROP CONSTRAINT ${k.name}, ADD CONSTRAINT ${k.name} ${k.def}`
      ));
    }
    throw new Error(`Database ${this.name} was created, but its foreign keys do not work. Run the command again.`);
  }

  /** CREATE DATABASE, sorting by byte like Spanner and SQLite: the stores rely on it for keyset paging. */
  private async createDatabase(c: PoolClient): Promise<void> {
    const create = `CREATE DATABASE ${quoteIdent(this.name)} WITH TEMPLATE template0 ENCODING 'UTF8'`;
    if (this.flavor !== POSTGRES) {
      const colocated = !/^(0|off|false)$/i.test(process.env.SPANNERCG_YUGABYTE_COLOCATION ?? '');
      await c.query(`${create} LC_COLLATE 'C' LC_CTYPE 'en_US.UTF-8' COLOCATION = ${colocated}`);
      return;
    }
    const { rows: [server] } = await c.query<{ version: string; num: string }>(
      `SELECT version(), current_setting('server_version_num') AS num`
    );
    if (server!.version.includes('-YB-')) {
      throw unsupportedServer('This is a YugabyteDB server: use the yugabyte backend, not postgres.');
    }
    const major = Math.trunc(Number(server!.num) / 10_000);
    if (major < MIN_POSTGRES_MAJOR) {
      throw unsupportedServer(`This server runs PostgreSQL ${major}; version ${MIN_POSTGRES_MAJOR} or later is required.`);
    }
    // LC_CTYPE decides how non-English letters are lower-cased and split into
    // words. Which locales exist depends on the server's operating system.
    // Without naming libc, a cluster set up for ICU would sort by ICU's rules.
    const libc = major >= 15 ? 'LOCALE_PROVIDER libc ' : '';
    const locales = ['en_US.UTF-8', 'C.UTF-8'].map((l) => `${libc}LC_COLLATE 'C' LC_CTYPE '${l}'`);
    if (major >= 17) locales.push(`LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8' LC_COLLATE 'C' LC_CTYPE 'C'`);
    for (;;) {
      const locale = locales.shift()!;
      try {
        await c.query(`${create} ${locale}`);
        return;
      } catch (err) {
        // 42809: the server has no such locale. 22023: it has, for another encoding.
        if (locales.length === 0 || !['42809', '22023'].includes((err as { code?: string }).code ?? '')) throw err;
      }
    }
  }

  /** Run DDL statements in order on one connection. */
  async updateSchema(statements: string[]): Promise<[{ promise(): Promise<unknown> }]> {
    await withConnection(this.getPool(), this.nodes, async (c) => {
      for (const statement of statements) await c.query(statement);
    });
    return [{ promise: async () => undefined }];
  }

  /** Concurrent DDL conflicts in the catalog; the losers just run again. */
  private async retryDdl(fn: () => Promise<unknown>): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await fn();
        return;
      } catch (err) {
        const { code, sqlState } = err as YugabyteError;
        // IF NOT EXISTS still races: 23505 on pg_class, 42P07/42710 duplicate object, or
        // XX000 "relation N deleted while still in use". Every statement is safe to repeat.
        const raced = code === GRPC.ABORTED || ['23505', '42P07', '42710', 'XX000'].includes(sqlState ?? '');
        if (!raced || attempt >= 20) throw err;
        await sleep(250 + Math.random() * 500);
      }
    }
  }

  async delete(): Promise<void> {
    await this.close();
    await this.retryDdl(() => this.admin((c) => c.query(`DROP DATABASE ${quoteIdent(this.name)} WITH (FORCE)`)));
  }

  async close(): Promise<void> {
    const pool = this.pool;
    this.pool = null;
    await pool?.end().catch(() => undefined);
  }
}

/** After a conflict or a lost connection, but only once when no node could be
 *  reached at all: every one was just tried, and the caller should hear soon. */
function worthRetrying(err: YugabyteError & { unreachable?: boolean }, attempt: number): boolean {
  if (err.code !== GRPC.ABORTED && err.code !== GRPC.UNAVAILABLE) return false;
  return attempt < (err.unreachable ? 1 : MAX_RETRIES);
}

/** Failures caused by the data in a batch rather than by the server or schema. */
function isRowError(err: YugabyteError): boolean {
  return err.sqlState === undefined
    ? err.code === GRPC.NOT_FOUND // missingRowError
    : /^(22|23|54)/.test(err.sqlState);
}

function unsupportedServer(message: string): YugabyteError {
  return Object.assign(new Error(message), { code: GRPC.FAILED_PRECONDITION });
}

export function createYugabyteClient(endpoint: string, backend: YsqlBackend = 'yugabyte'): SpannerClient {
  const flavor = ysqlFlavor(backend)!;
  const parsed = parseYugabyteEndpoint(endpoint, flavor);
  const nodes = new HostPicker(parsed.hosts);
  const instance: SpannerInstance = {
    database: (id) => new YugabyteDatabase(flavor, parsed, nodes, id),
    exists: async () => [true],
  };
  return { instance: () => instance, close: () => undefined };
}

/** Stand-in for the `@google-cloud/spanner` module: only MutationGroup is used. */
export const yugabyteModule: SpannerModule = {
  Spanner: class {
    constructor() {
      throw new Error('YugabyteDB and PostgreSQL connections are created by createSpannerClient(profile)');
    }
  } as unknown as SpannerModule['Spanner'],
  MutationGroup: YugabyteMutationGroup,
};

function readSchema(file: string, backend: YsqlBackend): string[] {
  const statements = fs
    .readFileSync(path.join(__dirname, file), 'utf8')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return backend === 'postgres' ? statements.map(toPostgresDdl) : statements;
}

/**
 * The schema files are written for YugabyteDB. PostgreSQL has the same tables;
 * its indexes differ, mostly because it refuses a B-tree entry over 2.7 kB:
 *   * qualified_name may take 4 kB, and is only ever looked up whole: a hash index.
 *   * INCLUDE would add symbol_norm, which has no limit. It would not save a read
 *     either: queries also select primary key columns, which only YugabyteDB
 *     keeps in every index.
 */
function toPostgresDdl(statement: string): string {
  if (!statement.startsWith('CREATE INDEX')) return statement;
  return statement
    .replace(' NONCONCURRENTLY', '')
    .replace('USING ybgin', 'USING gin')
    .replace('(qualified_name ASC)', 'USING hash (qualified_name)')
    .replace(/\s+INCLUDE \([^)]*\)/, '');
}

export const getYugabyteGraphDDL = (backend: YsqlBackend = 'yugabyte'): string[] =>
  readSchema('schema.graph.sql', backend);
export const getYugabyteRegistryDDL = (backend: YsqlBackend = 'yugabyte'): string[] =>
  readSchema('schema.registry.sql', backend);
