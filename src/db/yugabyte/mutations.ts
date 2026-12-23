/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Spanner mutations as set-based YSQL statements.
 *
 * Rows travel as one JSON parameter through `json_populate_recordset(NULL::t)`,
 * so PostgreSQL applies the table's own column types and one plan shape serves
 * any batch size.
 */

import type { SpannerMutationGroup } from '../spanner-client';
import { GRPC, type YugabyteError } from './errors';
import { toYsqlJson } from './dialect';

export type MutationKind = 'insert' | 'update' | 'upsert' | 'delete';
export type Row = Record<string, unknown>;
type Key = string | Array<string | number | Buffer>;

export interface Mutation {
  kind: MutationKind;
  table: string;
  /** For `delete`, rows hold only primary-key columns. */
  rows: Row[];
}

/** Primary keys, in the order the stores pass delete keys. Checked against the
 *  live schema by __tests__/yugabyte/driver.test.ts. */
export const PRIMARY_KEYS: Readonly<Record<string, readonly string[]>> = {
  schema_versions: ['version'],
  files: ['path'],
  file_contents: ['path'],
  nodes: ['id'],
  edges: ['id', 'target', 'kind', 'line_key', 'col_key'],
  unresolved_refs: ['ref_id'],
  name_segment_vocab: ['segment', 'name'],
  project_metadata: ['key'],
  repos: ['repo_id'],
  registry_files: ['repo_id', 'file_path'],
  symbol_defs: ['repo_id', 'file_path', 'symbol_hash'],
  symbol_refs: ['repo_id', 'file_path', 'symbol_hash', 'edge_kind'],
  index_jobs: ['repo_id', 'job_id'],
  job_planned_files: ['repo_id', 'job_id', 'seq'],
  job_events: ['repo_id', 'job_id', 'seq'],
};
const BYTES_COLUMNS = new Set(['symbol_hash']);
const COMMIT_TIMESTAMP = 'spanner.commit_timestamp()';

function primaryKey(table: string): readonly string[] {
  const pk = PRIMARY_KEYS[table];
  if (!pk) throw new Error(`YugabyteDB backend: unknown table "${table}"`);
  return pk;
}

export const asArray = <T>(v: T | T[]): T[] => (Array.isArray(v) ? v : [v]);

export function deleteMutation(table: string, keys: Key[]): Mutation {
  const pk = primaryKey(table);
  const rows = keys.map((key) => {
    const parts = asArray(key as string | number | Buffer);
    if (parts.length !== pk.length) {
      throw new Error(`YugabyteDB backend: ${table} delete needs a full key (${pk.join(', ')})`);
    }
    return Object.fromEntries(pk.map((col, i) => [col, parts[i]]));
  });
  return { kind: 'delete', table, rows };
}

export class YugabyteMutationGroup implements SpannerMutationGroup {
  readonly mutations: Mutation[] = [];
  insert(table: string, rows: object | object[]): void {
    this.mutations.push({ kind: 'insert', table, rows: asArray(rows) as Row[] });
  }
  update(table: string, rows: object | object[]): void {
    this.mutations.push({ kind: 'update', table, rows: asArray(rows) as Row[] });
  }
  upsert(table: string, rows: object | object[]): void {
    this.mutations.push({ kind: 'upsert', table, rows: asArray(rows) as Row[] });
  }
  deleteRows(table: string, keys: Key[]): void {
    this.mutations.push(deleteMutation(table, keys));
  }
}

function bytesOf(v: unknown): Buffer | null {
  if (Buffer.isBuffer(v)) return v;
  if (v instanceof Uint8Array) return Buffer.from(v);
  return null;
}

/** Buffers become bytea hex. The Spanner client takes BYTES as base64 too. */
function encodeCell(column: string, v: unknown): unknown {
  const bytes = bytesOf(v) ?? (BYTES_COLUMNS.has(column) && typeof v === 'string' ? Buffer.from(v, 'base64') : null);
  return bytes ? `\\x${bytes.toString('hex')}` : v;
}

/** Column set plus which columns take the commit timestamp: rows that share it
 *  can share a statement. */
function shapeOf(m: Mutation, row: Row): string {
  const cols = Object.keys(row).filter((c) => row[c] !== undefined).sort();
  return `${m.kind} ${m.table} ${cols.map((c) => (row[c] === COMMIT_TIMESTAMP ? `${c}!` : c)).join(',')}`;
}

interface Bucket {
  kind: MutationKind;
  table: string;
  shape: string;
  rows: Row[];
  keys: Set<string>;
}

const keyOf = (pk: readonly string[], row: Row): string => JSON.stringify(pk.map((c) => encodeCell(c, row[c])));

/**
 * Merge mutations into few statements without reordering two writes to the
 * same row: a row joins an earlier bucket only if no later bucket for that
 * table holds its key. Writes to different tables may still move relative to
 * each other, so a caller that depends on parent-before-child order inside ONE
 * transaction must pass `coalesce: false`.
 */
function bucketize(mutations: readonly Mutation[], coalesce: boolean): Bucket[] {
  const all: Bucket[] = [];
  const byTable = new Map<string, Bucket[]>();
  for (const m of mutations) {
    const pk = primaryKey(m.table);
    let buckets = byTable.get(m.table);
    if (!buckets) byTable.set(m.table, (buckets = []));
    for (const row of m.rows) {
      const shape = shapeOf(m, row);
      const key = keyOf(pk, row);
      let target: Bucket | undefined;
      if (!coalesce) {
        const last = all[all.length - 1];
        if (last?.shape === shape) target = last;
      } else {
        for (let i = buckets.length - 1; i >= 0; i--) {
          if (buckets[i]!.shape === shape) target = buckets[i];
          if (target || buckets[i]!.keys.has(key)) break;
        }
      }
      if (!target) {
        target = { kind: m.kind, table: m.table, shape, rows: [], keys: new Set() };
        all.push(target);
        buckets.push(target);
      }
      target.rows.push(row);
      target.keys.add(key);
    }
  }
  return all;
}

export interface Statement {
  text: string;
  values: [string];
  /** Set for `update`: Spanner fails when a row is missing. */
  expectRows?: number;
  table: string;
}

const MAX_ROWS = 1000;
const MAX_JSON_CHARS = 8 * 1024 * 1024;

function buildText(kind: MutationKind, table: string, columns: string[], stamped: ReadonlySet<string>): string {
  const pk = primaryKey(table);
  const source = `json_populate_recordset(NULL::${table}, $1::json) AS s`;
  const value = (c: string): string => (stamped.has(c) ? 'statement_timestamp()' : `s.${c}`);
  const match = pk.map((c) => `t.${c} = s.${c}`).join(' AND ');
  const assigned = columns.filter((c) => !pk.includes(c));
  switch (kind) {
    case 'delete':
      return `DELETE FROM ${table} AS t USING ${source} WHERE ${match}`;
    case 'update':
      return `UPDATE ${table} AS t SET ${assigned.map((c) => `${c} = ${value(c)}`).join(', ')} FROM ${source} WHERE ${match}`;
    case 'insert':
    case 'upsert': {
      const insert = `INSERT INTO ${table} (${columns.join(', ')}) SELECT ${columns.map(value).join(', ')} FROM ${source}`;
      if (kind === 'insert') return insert;
      const action = assigned.length > 0
        ? `DO UPDATE SET ${assigned.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}`
        : 'DO NOTHING';
      return `${insert} ON CONFLICT (${pk.join(', ')}) ${action}`;
    }
  }
}

const IDENTIFIER_RE = /^[a-z_][a-z0-9_]*$/;

export function buildStatements(mutations: readonly Mutation[], opts: { coalesce: boolean }): Statement[] {
  const out: Statement[] = [];
  for (const bucket of bucketize(mutations, opts.coalesce)) {
    const pk = primaryKey(bucket.table);
    const sample = bucket.rows[0]!;
    const columns = Object.keys(sample).filter((c) => sample[c] !== undefined);
    for (const c of columns) {
      if (!IDENTIFIER_RE.test(c)) throw new Error(`YugabyteDB backend: invalid column name "${c}"`);
    }
    for (const c of pk) {
      if (!columns.includes(c)) throw new Error(`YugabyteDB backend: ${bucket.table} ${bucket.kind} is missing key column ${c}`);
    }
    const stamped = new Set(columns.filter((c) => sample[c] === COMMIT_TIMESTAMP));
    if (bucket.kind === 'update' && columns.length === pk.length) continue;
    const sent = columns.filter((c) => !stamped.has(c));
    let rows = bucket.rows.map((row) => Object.fromEntries(sent.map((c) => [c, encodeCell(c, row[c])])));
    if (bucket.kind !== 'insert') {
      // ON CONFLICT may not touch a row twice in one statement; last write wins.
      const byKey = new Map<string, Row>();
      for (const row of rows) byKey.set(JSON.stringify(pk.map((c) => row[c])), row);
      rows = [...byKey.values()];
    }
    const text = buildText(bucket.kind, bucket.table, columns, stamped);
    const push = (chunk: Row[]): void => {
      const json = toYsqlJson(chunk);
      if (json.length > MAX_JSON_CHARS && chunk.length > 1) {
        const half = chunk.length >> 1;
        push(chunk.slice(0, half));
        push(chunk.slice(half));
        return;
      }
      out.push({
        text,
        values: [json],
        table: bucket.table,
        ...(bucket.kind === 'update' ? { expectRows: chunk.length } : {}),
      });
    };
    for (let i = 0; i < rows.length; i += MAX_ROWS) push(rows.slice(i, i + MAX_ROWS));
  }
  return out;
}

export function missingRowError(table: string): YugabyteError {
  return Object.assign(new Error(`Row not found in table ${table}: cannot update a row that does not exist`), {
    code: GRPC.NOT_FOUND,
  });
}
