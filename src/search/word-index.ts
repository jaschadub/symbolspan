/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * The full-text index behind plain-language.ts: one document per symbol, with
 * names split into words, and the words stemmed.
 *
 * It lives in `question-index.db` next to the graph, so that only the first
 * question after an index run has to build it, and a later one adds what
 * changed. The file can be deleted at any time. A graph in memory, or a folder
 * that cannot be written, gets a temporary table instead.
 */

import * as path from 'path';
import { graphVersion, withoutNewVersion } from '../db/name-list';
import type { SqliteDatabase } from '../db/sqlite-adapter';
import { logDebug } from '../errors';

/** Raise this when the documents or tables change. */
const FORMAT = '1';
/** From this share of changed files on, building from scratch is faster. */
const REBUILD_SHARE = 0.3;

/** Kinds that say nothing about what the code does. */
export const SKIPPED_KINDS = ['import', 'export', 'parameter'];
const INDEXED = `kind NOT IN (${SKIPPED_KINDS.map((k) => `'${k}'`).join(', ')})`;

/** "parseHTTPRequest_v2" → "parse HTTP Request v2". */
export function splitWords(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

interface SymbolRow {
  rowid: number; kind: string; name: string; file_path: string; docstring: string | null; signature: string | null;
}

export class WordIndex {
  private version = '';
  private schema: 'questions' | 'temp' | null = null;
  /** How many symbols are indexed. */
  symbols = 0;

  constructor(private readonly db: SqliteDatabase) {}

  /** Bring the index up to date. Returns whether the graph changed since the last call. */
  refresh(): boolean {
    const version = graphVersion(this.db);
    if (version === this.version) return false;
    withoutNewVersion(this.db, () => {
      this.schema ??= this.attach();
      try {
        this.update(this.schema);
      } catch (error) {
        if (this.schema === 'temp') throw error;
        // Another process is writing it, or it is damaged: this process builds its own.
        logDebug('Could not use the question index on disk', { error: String(error) });
        this.db.exec('DETACH questions');
        this.schema = 'temp';
        this.update('temp');
      }
    });
    this.version = version;
    return true;
  }

  private attach(): 'questions' | 'temp' {
    const main = (this.db.prepare('PRAGMA database_list').all() as Array<{ name: string; file: string }>)
      .find((d) => d.name === 'main')?.file;
    if (!main) return 'temp';
    try {
      this.db.prepare('ATTACH ? AS questions').run(path.join(path.dirname(main), 'question-index.db'));
      return 'questions';
    } catch (error) {
      logDebug('Could not open the question index on disk', { error: String(error) });
      return 'temp';
    }
  }

  private update(schema: 'questions' | 'temp'): void {
    this.db.transaction(() => {
      this.db.exec(`CREATE TABLE IF NOT EXISTS ${schema}.question_format (format TEXT)`);
      const format = this.db.prepare(`SELECT format FROM ${schema}.question_format`).get() as { format: string } | undefined;
      if (format?.format !== FORMAT) this.reset(schema);

      const known = new Map((this.db.prepare(`SELECT path, stamp FROM ${schema}.question_files`).all() as
        Array<{ path: string; stamp: string }>).map((r) => [r.path, r.stamp]));
      const stamps = this.stamps();
      const gone = [...known.keys()].filter((p) => stamps.get(p) !== known.get(p));
      const fresh = [...stamps.keys()].filter((p) => stamps.get(p) !== known.get(p));

      if (gone.length + fresh.length > 0) {
        if (known.size === 0 || fresh.length > stamps.size * REBUILD_SHARE) {
          if (known.size > 0) this.reset(schema);
          this.add(schema, this.db.prepare(
            `SELECT rowid, kind, name, file_path, docstring, signature FROM nodes WHERE ${INDEXED} ORDER BY rowid`
          ).iterate() as IterableIterator<SymbolRow>, stamps);
        } else {
          this.remove(schema, gone);
          const read = this.db.prepare(
            `SELECT rowid, kind, name, file_path, docstring, signature FROM nodes WHERE file_path = ? AND ${INDEXED} ORDER BY rowid`);
          for (const p of fresh) {
            this.add(schema, read.all(p) as SymbolRow[], new Map([[p, stamps.get(p)!]]));
          }
        }
      }
      this.symbols = (this.db.prepare(`SELECT COALESCE(SUM(symbols), 0) AS n FROM ${schema}.question_files`).get() as { n: number }).n;
    })();
  }

  private reset(schema: string): void {
    this.db.exec(`
      DROP TABLE IF EXISTS ${schema}.plain_words;
      DROP TABLE IF EXISTS ${schema}.question_files;
      DELETE FROM ${schema}.question_format;
      INSERT INTO ${schema}.question_format VALUES ('${FORMAT}');
      CREATE TABLE ${schema}.question_files (path TEXT PRIMARY KEY, stamp TEXT NOT NULL, symbols INTEGER NOT NULL, rowids TEXT NOT NULL);
      CREATE VIRTUAL TABLE ${schema}.plain_words
        USING fts5(body, path, content='', contentless_delete=1, tokenize='porter unicode61');
    `);
  }

  /** What identifies the state of each file: its content, and which rows its symbols have. */
  private stamps(): Map<string, string> {
    const indexed = new Map((this.db.prepare('SELECT path, content_hash, indexed_at FROM files').all() as
      Array<{ path: string; content_hash: string; indexed_at: number }>).map((f) => [f.path, `${f.content_hash}:${f.indexed_at}`]));
    const rows = this.db.prepare(
      'SELECT file_path AS path, COUNT(*) AS n, MIN(rowid) AS low, MAX(rowid) AS high, SUM(rowid) AS sum FROM nodes GROUP BY file_path'
    ).all() as Array<{ path: string; n: number; low: number; high: number; sum: number }>;
    return new Map(rows.map((r) => [r.path, `${indexed.get(r.path) ?? ''}:${r.n}:${r.low}:${r.high}:${r.sum}`]));
  }

  private remove(schema: string, paths: string[]): void {
    const rowids = this.db.prepare(`SELECT rowids FROM ${schema}.question_files WHERE path = ?`);
    const words = this.db.prepare(`DELETE FROM ${schema}.plain_words WHERE rowid = ?`);
    const file = this.db.prepare(`DELETE FROM ${schema}.question_files WHERE path = ?`);
    for (const p of paths) {
      for (const id of JSON.parse((rowids.get(p) as { rowids: string }).rowids) as number[]) words.run(id);
      file.run(p);
    }
  }

  /** Index the given symbols, and record every file in `stamps` as done. */
  private add(schema: string, rows: Iterable<SymbolRow>, stamps: Map<string, string>): void {
    const insert = this.db.prepare(`INSERT INTO ${schema}.plain_words(rowid, body, path) VALUES (?, ?, ?)`);
    const rowids = new Map<string, number[]>([...stamps.keys()].map((p) => [p, []]));
    let lastPath = '';
    let pathWords = '';
    for (const r of rows) {
      const text = r.kind === 'file' ? ''
        : `${r.kind} ${r.name} ${(r.signature ?? '').slice(0, 300)} ${r.docstring ?? ''}`.slice(0, 1200);
      if (r.file_path !== lastPath) pathWords = splitWords(lastPath = r.file_path);
      insert.run(r.rowid, splitWords(text), pathWords);
      rowids.get(r.file_path)?.push(r.rowid);
    }
    const file = this.db.prepare(`INSERT INTO ${schema}.question_files(path, stamp, symbols, rowids) VALUES (?, ?, ?, ?)`);
    for (const [p, ids] of rowids) file.run(p, stamps.get(p), ids.length, JSON.stringify(ids));
  }
}
