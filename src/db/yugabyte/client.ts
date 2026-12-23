/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * YugabyteDB implementation of the structural client interface in
 * ../spanner-client.ts, over YSQL with node-postgres. The stores run on it
 * unchanged, except for the queries in ./queries.ts.
 */

import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';
import type { Pool as PgPool, PoolClient, PoolConfig, QueryConfig } from 'pg';
import type {
  SpannerClient,
  SpannerDatabase,
  SpannerInstance,
  SpannerModule,
  SpannerMutationGroup,
  SpannerRwTransaction,
} from '../spanner-client';
import { parseYugabyteEndpoint, type ParsedYugabyteEndpoint } from './endpoint';
import { bindParams, compileQuery } from './dialect';
import { GRPC, breaksConnection, toYugabyteError, type YugabyteError } from './errors';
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

const CONNECT_TIMEOUT_MS = 10_000;
const DEFAULT_TIMEOUT_MS = 120_000;
/** Total time a contended read-write transaction keeps retrying. */
const TRANSACTION_RETRY_MS = 60_000;
/** Mutation groups committed together. Smaller costs round trips, larger
 *  costs more redone work when one conflicts. */
const GROUPS_PER_COMMIT = 1000;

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

function poolSize(): number {
  const n = Math.trunc(Number(process.env.SPANNERCG_YUGABYTE_POOL_SIZE ?? 8));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 64) : 8;
}

function openPool(ep: ParsedYugabyteEndpoint, database: string, max: number): PgPool {
  const pool = new (loadPg().Pool)({
    host: ep.host,
    port: ep.port,
    user: ep.user,
    // undefined falls through to node-postgres: PGPASSWORD, then ~/.pgpass.
    password: process.env.SPANNERCG_YUGABYTE_PASSWORD || undefined,
    database,
    ssl: sslConfig(ep),
    max,
    application_name: 'spannercg',
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    statement_timeout: DEFAULT_TIMEOUT_MS,
    idleTimeoutMillis: 10_000,
    allowExitOnIdle: true, // an idle pool must not keep the CLI alive
    types: { getTypeParser } as PoolConfig['types'],
  });
  // An idle connection dropped by the server is replaced on next use.
  pool.on('error', () => undefined);
  return pool;
}

async function withConnection<T>(pool: PgPool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    throw toYugabyteError(err);
  }
  let broken = false;
  // Without a listener, a connection lost while checked out is an uncaught 'error' event.
  const onError = (): void => { broken = true; };
  client.on('error', onError);
  try {
    return await fn(client);
  } catch (err) {
    const wrapped = toYugabyteError(err);
    broken ||= breaksConnection(wrapped);
    throw wrapped;
  } finally {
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

  constructor(private readonly endpoint: ParsedYugabyteEndpoint, private readonly name: string) {
    this.formattedName_ = name;
  }

  private getPool(): PgPool {
    return (this.pool ??= openPool(this.endpoint, this.name, poolSize()));
  }

  /** Run on the maintenance database: CREATE/DROP DATABASE cannot run on the target. */
  private async admin<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const pool = openPool(this.endpoint, this.endpoint.adminDatabase, 1);
    try {
      return await withConnection(pool, fn);
    } finally {
      await pool.end().catch(() => undefined);
    }
  }

  async run(query: RunRequest): Promise<[Row[]]> {
    for (let attempt = 0; ; attempt++) {
      try {
        return [await withConnection(this.getPool(), (c) => runCompiled(c, query))];
      } catch (err) {
        // Reads are safe to repeat: conflicts a few times, and once for a
        // pooled connection the server closed while it was idle.
        const { code } = err as YugabyteError;
        if (!(code === GRPC.ABORTED && attempt < 5) && !(code === GRPC.UNAVAILABLE && attempt < 1)) throw err;
        await backoff(attempt);
      }
    }
  }

  runStream(query: RunRequest): NodeJS.ReadableStream & { destroy(error?: Error): void } {
    const pool = this.getPool();
    async function* rows(): AsyncGenerator<Row> {
      const compiled = compileQuery(query.sql);
      const values = bindParams(compiled, query.params, query.sql);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const QueryStream = require('pg-query-stream') as typeof import('pg-query-stream');
      for (let attempt = 0; ; attempt++) {
        let delivered = false;
        let client: PoolClient | null = null;
        let finished = false;
        try {
          client = await pool.connect();
          client.on('error', () => undefined);
          const stream = client.query(
            new QueryStream(compiled.text, values, { batchSize: 1000, types: { getTypeParser } as never })
          );
          for await (const row of stream) {
            delivered = true;
            yield row as Row;
          }
          finished = true;
          return;
        } catch (err) {
          const wrapped = toYugabyteError(err);
          if (delivered || attempt >= 5 || wrapped.code !== GRPC.ABORTED) throw wrapped;
          await backoff(attempt);
        } finally {
          client?.removeAllListeners('error');
          // A half-read cursor leaves the connection mid-protocol: discard it.
          client?.release(!finished);
        }
      }
    }
    return Readable.from(rows(), { objectMode: true });
  }

  async runTransactionAsync<T>(fn: (txn: SpannerRwTransaction) => Promise<T>): Promise<T> {
    const deadline = Date.now() + TRANSACTION_RETRY_MS;
    for (let attempt = 0; ; attempt++) {
      try {
        return await withConnection(this.getPool(), async (client) => {
          await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
          const txn = new YugabyteTransaction(client);
          try {
            const result = await fn(txn);
            if (!txn.committed) await client.query('ROLLBACK');
            return result;
          } catch (err) {
            if (!txn.committed) await client.query('ROLLBACK').catch(() => undefined);
            throw err;
          }
        });
      } catch (err) {
        if ((err as YugabyteError).code !== GRPC.ABORTED || Date.now() >= deadline) throw err;
        await backoff(attempt);
      }
    }
  }

  table(name: string): ReturnType<SpannerDatabase['table']> {
    const write = (kind: 'insert' | 'update' | 'upsert') => (rows: Row | Row[]): Promise<unknown> =>
      this.runTransactionAsync(async (txn) => {
        txn[kind](name, rows);
        await txn.commit();
      });
    return { insert: write('insert'), update: write('update'), upsert: write('upsert') };
  }

  /**
   * Groups are independent, so many share one transaction. If a transaction
   * fails because of a row in it, it is split until the bad group is alone:
   * the caller still learns exactly which group failed, and the rest land.
   */
  batchWriteAtLeastOnce(groups: SpannerMutationGroup[]): NodeJS.ReadableStream {
    const pool = this.getPool();
    type Response = { indexes: number[]; status: { code: number; message?: string } };
    async function* apply(from: number, to: number): AsyncGenerator<Response> {
      const indexes = Array.from({ length: to - from }, (_, i) => from + i);
      const mutations = (groups.slice(from, to) as YugabyteMutationGroup[]).flatMap((g) => g.mutations);
      let failure: YugabyteError | null = null;
      for (let attempt = 0; ; attempt++) {
        try {
          await withConnection(pool, async (client) => {
            await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
            try {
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
    const colocated = !/^(0|off|false)$/i.test(process.env.SPANNERCG_YUGABYTE_COLOCATION ?? '');
    try {
      await this.retryDdl(() =>
        this.admin((c) =>
          c.query(
            `CREATE DATABASE ${quoteIdent(this.name)} WITH TEMPLATE template0 ENCODING 'UTF8' ` +
            // Byte order, like Spanner and SQLite: the stores rely on it for keyset paging.
            `LC_COLLATE 'C' LC_CTYPE 'en_US.UTF-8' COLOCATION = ${colocated}`
          )
        )
      );
    } catch (err) {
      if ((err as YugabyteError).code !== GRPC.ALREADY_EXISTS) throw err;
      if (await this.schemaComplete()) throw err;
    }
    await this.retryDdl(async () => {
      if (await this.schemaComplete()) return;
      await this.updateSchema([
        ...(options?.schema ?? []),
        'CREATE TABLE IF NOT EXISTS spannercg_schema (version int8 PRIMARY KEY)',
        `INSERT INTO spannercg_schema VALUES (${YUGABYTE_SCHEMA_VERSION}) ON CONFLICT DO NOTHING`,
      ]);
    });
    return [this, { promise: async () => undefined }];
  }

  /** Run DDL statements in order on one connection. */
  async updateSchema(statements: string[]): Promise<[{ promise(): Promise<unknown> }]> {
    await withConnection(this.getPool(), async (c) => {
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

/** Failures caused by the data in a batch rather than by the server or schema. */
function isRowError(err: YugabyteError): boolean {
  return err.sqlState === undefined
    ? err.code === GRPC.NOT_FOUND // missingRowError
    : /^(22|23|54)/.test(err.sqlState);
}

export function createYugabyteClient(endpoint: string): SpannerClient {
  const parsed = parseYugabyteEndpoint(endpoint);
  const instance: SpannerInstance = {
    database: (id) => new YugabyteDatabase(parsed, id),
    exists: async () => [true],
  };
  return { instance: () => instance, close: () => undefined };
}

/** Stand-in for the `@google-cloud/spanner` module: only MutationGroup is used. */
export const yugabyteModule: SpannerModule = {
  Spanner: class {
    constructor() {
      throw new Error('YugabyteDB connections are created by createSpannerClient(profile)');
    }
  } as unknown as SpannerModule['Spanner'],
  MutationGroup: YugabyteMutationGroup,
};

function readSchema(file: string): string[] {
  return fs
    .readFileSync(path.join(__dirname, file), 'utf8')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export const getYugabyteGraphDDL = (): string[] => readSchema('schema.graph.sql');
export const getYugabyteRegistryDDL = (): string[] => readSchema('schema.registry.sql');
