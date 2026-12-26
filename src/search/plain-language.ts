/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Search for questions in plain words ("how are routes registered").
 *
 * `nodes_fts` keeps a camelCase name as one token and does not stem, so
 * "registered routes" misses `registerRoute`. This index splits names into
 * words and stems them, then reranks the matches with a few rules: where the
 * words also appear in the file name, how much of a file matches, and what kind
 * of file it is.
 *
 * It reads only the `nodes` table (names, signatures, doc comments, paths),
 * never function bodies, so it holds nothing that private mode removed.
 *
 * The rules and their weights follow Semble (https://github.com/MinishLab/semble,
 * MIT License, Copyright (c) 2026 Thomas van Dongen).
 */

import * as path from 'path';
import type { SqliteDatabase } from '../db/sqlite-adapter';
import type { StaticEmbeddings } from './static-embeddings';
import { isTestFile, isDistinctiveIdentifier } from './query-utils';

const STOP_WORDS = new Set((
  'a an and are as at be by do does for from has have how i if in is it its not of on or the to was ' +
  'what when where which who why with that this can'
).split(' '));

/** Kinds that say nothing about what the code does. */
const SKIPPED_KINDS = ['import', 'export', 'parameter'];
const DEFINITION_KINDS = [
  'class', 'interface', 'struct', 'trait', 'protocol', 'enum', 'type_alias',
  'function', 'method', 'component', 'module', 'namespace',
];

/** How many matching symbols are reranked. */
const CANDIDATES = 150;
const PATH_WEIGHT = 3;
const FILE_COHERENCE = 0.3;
const NAMED_DEFINITION = 1.5;
const SAME_FILE_DECAY = 0.3;
/** Share of the score that comes from the search model, when one is set. */
const MODEL_WEIGHT = 0.5;

/** "parseHTTPRequest_v2" → "parse HTTP Request v2". */
export function splitWords(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The words of a query that carry meaning, or all of them if none do. */
function contentWords(query: string): string[] {
  const words = splitWords(query).toLowerCase().split(' ').filter(Boolean);
  const kept = words.filter((w) => !STOP_WORDS.has(w));
  return [...new Set(kept.length > 0 ? kept : words)];
}

/**
 * Several words, not only identifiers: a question, not a symbol lookup.
 * SPANNERCG_PLAIN_LANGUAGE=0 answers no to all, which restores the old ranking.
 */
export function isPlainLanguage(query: string): boolean {
  if (process.env.SPANNERCG_PLAIN_LANGUAGE === '0') return false;
  const tokens = query.trim().split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t));
  if (tokens.length < 2) return false;
  const identifiers = tokens.filter((t) => isDistinctiveIdentifier(t) || /\w(?:::|\.|->)\w/.test(t));
  return identifiers.length <= tokens.length / 2;
}

/** Whether the query is about tests. "excluding tests" and "not tests/" are not. */
export function asksForTests(query: string): boolean {
  const rest = query.replace(/\b(?:exclud\w*|except|without|ignor\w*|not|no|skip\w*|non)[\s-]+(?:\w+\s+)?(?:tests?|specs?)\b/gi, ' ');
  return /\b(?:tests?|testing|specs?)\b/i.test(rest);
}

/** Paths written in the query, such as "pkg/controller/deployment". */
function namedPaths(query: string): string[] {
  return (query.match(/[\w.@-]+(?:\/[\w.@-]+)+/g) ?? []).map((p) => p.replace(/\.+$/, '')).slice(0, 4);
}

function pathPenalty(filePath: string, wantsTests: boolean): number {
  const p = filePath.toLowerCase();
  let penalty = 1;
  if (!wantsTests && isTestFile(filePath)) penalty *= 0.3;
  if (/(?:^|\/)(?:_?compat|legacy)\//.test(p)) penalty *= 0.3;
  if (/(?:^|\/)(?:__init__\.py|package-info\.java)$/.test(p)) penalty *= 0.5;
  if (p.endsWith('.d.ts')) penalty *= 0.7;
  return penalty;
}

/** Share of the query's words that the file name or its folder also has. */
function pathOverlap(filePath: string, words: string[]): number {
  const { name, dir } = path.posix.parse(filePath);
  const parts = splitWords(`${name} ${path.posix.basename(dir)}`).toLowerCase().split(' ');
  const same = (a: string, b: string) =>
    a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));
  return words.filter((w) => parts.some((part) => same(w, part))).length / words.length;
}

interface Candidate { rowid: number; filePath: string; score: number }

export interface PlainLanguageFilter { kinds?: string[]; languages?: string[] }

export class PlainLanguageIndex {
  private builtAt = '';
  private vectors: { rowids: number[]; data: Int8Array } | null = null;

  constructor(
    private readonly db: SqliteDatabase,
    private readonly model: StaticEmbeddings | null = null,
  ) {}

  /** Row ids of `nodes`, best first, with their scores. */
  search(query: string, filter: PlainLanguageFilter = {}): Array<{ rowid: number; score: number }> {
    this.refresh();
    const words = contentWords(query);
    if (words.length === 0) return [];

    const candidates = new Map<number, Candidate>();
    const add = (rows: Array<{ rowid: number; filePath: string; score: number }>, weight: number) => {
      const top = Math.max(0, ...rows.map((r) => r.score));
      if (top <= 0) return;
      for (const r of rows) {
        const c = candidates.get(r.rowid) ?? { rowid: r.rowid, filePath: r.filePath, score: 0 };
        c.score += (weight * r.score) / top;
        candidates.set(r.rowid, c);
      }
    };
    add(this.matchWords(words, filter), this.model ? 1 - MODEL_WEIGHT : 1);
    if (this.model) add(this.matchMeaning(query, filter), MODEL_WEIGHT);
    if (candidates.size === 0) return [];

    this.boostNamedPaths(candidates, query, words, filter);
    this.boostFiles(candidates, words);
    this.boostNamedDefinitions(candidates, query, filter);

    const wantsTests = asksForTests(query);
    const ranked = [...candidates.values()];
    for (const c of ranked) c.score *= pathPenalty(c.filePath, wantsTests);
    ranked.sort((a, b) => b.score - a.score || a.rowid - b.rowid);

    // One file must not fill the list: each further hit in it counts less.
    const seen = new Map<string, number>();
    for (const c of ranked) {
      const earlier = seen.get(c.filePath) ?? 0;
      c.score *= SAME_FILE_DECAY ** earlier;
      seen.set(c.filePath, earlier + 1);
    }
    return ranked.sort((a, b) => b.score - a.score || a.rowid - b.rowid);
  }

  /** Build on first use, and again after the graph changed. */
  private refresh(): void {
    // data_version moves when another connection writes, total_changes when this one does.
    const version = () =>
      `${this.db.pragma('data_version', { simple: true })}:` +
      `${(this.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n}`;
    if (this.builtAt !== '' && this.builtAt === version()) return;

    this.db.exec('DROP TABLE IF EXISTS temp.plain_words');
    this.db.exec("CREATE VIRTUAL TABLE temp.plain_words USING fts5(body, path, content='', tokenize='porter unicode61')");
    const insert = this.db.prepare('INSERT INTO temp.plain_words(rowid, body, path) VALUES (?, ?, ?)');
    const rows = this.db.prepare(
      `SELECT rowid, kind, name, file_path, docstring, signature FROM nodes
       WHERE kind NOT IN (${SKIPPED_KINDS.map((k) => `'${k}'`).join(', ')}) ORDER BY rowid`
    );
    const rowids: number[] = [];
    const vectors: Int8Array[] = [];
    this.db.transaction(() => {
      for (const r of rows.iterate() as IterableIterator<{
        rowid: number; kind: string; name: string; file_path: string; docstring: string | null; signature: string | null;
      }>) {
        const text = r.kind === 'file' ? ''
          : `${r.kind} ${r.name} ${(r.signature ?? '').slice(0, 300)} ${r.docstring ?? ''}`.slice(0, 1200);
        insert.run(r.rowid, splitWords(text), splitWords(r.file_path));
        if (this.model) {
          rowids.push(r.rowid);
          vectors.push(this.model.encode(`${r.file_path}\n${text}`));
        }
      }
    })();
    if (this.model) {
      const data = new Int8Array(vectors.length * this.model.dimensions);
      vectors.forEach((v, i) => data.set(v, i * this.model!.dimensions));
      this.vectors = { rowids, data };
    }
    this.builtAt = version();
  }

  private filterSql({ kinds, languages }: PlainLanguageFilter): { sql: string; params: string[] } {
    let sql = '';
    if (kinds?.length) sql += ` AND nodes.kind IN (${kinds.map(() => '?').join(',')})`;
    if (languages?.length) sql += ` AND nodes.language IN (${languages.map(() => '?').join(',')})`;
    return { sql, params: [...(kinds ?? []), ...(languages ?? [])] };
  }

  private matchWords(words: string[], filter: PlainLanguageFilter, under?: string): Candidate[] {
    const { sql, params } = this.filterSql(filter);
    const inPath = under ? ' AND instr(nodes.file_path, ?) > 0' : '';
    return this.db.prepare(
      `SELECT nodes.rowid AS rowid, nodes.file_path AS filePath, -bm25(plain_words, 1.0, ${PATH_WEIGHT}.0) AS score
       FROM temp.plain_words JOIN nodes ON nodes.rowid = plain_words.rowid
       WHERE plain_words MATCH ?${sql}${inPath} ORDER BY score DESC, nodes.rowid LIMIT ${CANDIDATES}`
    ).all(words.map((w) => `"${w}"`).join(' OR '), ...params, ...(under ? [under] : [])) as Candidate[];
  }

  private matchMeaning(query: string, filter: PlainLanguageFilter): Candidate[] {
    const { rowids, data } = this.vectors!;
    const q = this.model!.encode(query);
    const size = q.length;
    const scores = new Float64Array(rowids.length);
    for (let i = 0, at = 0; i < rowids.length; i++, at += size) {
      let dot = 0;
      for (let j = 0; j < size; j++) dot += q[j]! * data[at + j]!;
      scores[i] = dot;
    }
    // A filter can discard most of the nearest symbols, so look further down.
    const wanted = filter.kinds?.length || filter.languages?.length ? CANDIDATES * 10 : CANDIDATES;
    const nearest = Array.from(scores.keys()).sort((a, b) => scores[b]! - scores[a]!).slice(0, wanted);
    const { sql, params } = this.filterSql(filter);
    const read = this.db.prepare(`SELECT file_path AS filePath FROM nodes WHERE rowid = ?${sql}`);
    const out: Candidate[] = [];
    for (const i of nearest) {
      const row = read.get(rowids[i]!, ...params) as { filePath: string } | undefined;
      if (row) out.push({ rowid: rowids[i]!, filePath: row.filePath, score: scores[i]! });
      if (out.length >= CANDIDATES) break;
    }
    return out;
  }

  /** The query names a folder or file: what matches in there comes first. */
  private boostNamedPaths(
    candidates: Map<number, Candidate>, query: string, words: string[], filter: PlainLanguageFilter,
  ): void {
    const top = Math.max(...[...candidates.values()].map((c) => c.score));
    for (const under of namedPaths(query)) {
      const rows = this.matchWords(words, filter, under);
      for (const r of rows) {
        const c = candidates.get(r.rowid) ?? { ...r, score: 0 };
        c.score += (top * r.score) / rows[0]!.score;
        candidates.set(r.rowid, c);
      }
    }
  }

  /** Raise the best hit of files that match in many places, and all hits of files named after the query. */
  private boostFiles(candidates: Map<number, Candidate>, words: string[]): void {
    const files = new Map<string, { sum: number; best: Candidate }>();
    for (const c of candidates.values()) {
      const f = files.get(c.filePath);
      if (!f) files.set(c.filePath, { sum: c.score, best: c });
      else {
        f.sum += c.score;
        if (c.score > f.best.score) f.best = c;
      }
    }
    const top = Math.max(...[...candidates.values()].map((c) => c.score));
    const topSum = Math.max(...[...files.values()].map((f) => f.sum));
    for (const f of files.values()) f.best.score += (top * FILE_COHERENCE * f.sum) / topSum;

    const boosted = Math.max(...[...candidates.values()].map((c) => c.score));
    for (const c of candidates.values()) c.score += boosted * pathOverlap(c.filePath, words);
  }

  /** "how extractors implement FromRequest": the definition of FromRequest is likely the answer. */
  private boostNamedDefinitions(candidates: Map<number, Candidate>, query: string, filter: PlainLanguageFilter): void {
    const names = [...new Set(query.match(/[A-Za-z_$][\w$]*/g) ?? [])].filter(isDistinctiveIdentifier).slice(0, 8);
    if (names.length === 0) return;
    const top = Math.max(...[...candidates.values()].map((c) => c.score));
    const { sql, params } = this.filterSql(filter);
    const read = this.db.prepare(
      `SELECT rowid, file_path AS filePath FROM nodes
       WHERE name = ? AND kind IN (${DEFINITION_KINDS.map((k) => `'${k}'`).join(', ')})${sql} ORDER BY rowid LIMIT 50`
    );
    for (const name of names) {
      for (const row of read.all(name, ...params) as Array<{ rowid: number; filePath: string }>) {
        const c = candidates.get(row.rowid) ?? { ...row, score: 0 };
        const stem = path.posix.parse(row.filePath).name.replace(/_/g, '').toLowerCase();
        c.score += top * NAMED_DEFINITION * (stem === name.replace(/_/g, '').toLowerCase() ? 1.5 : 1);
        candidates.set(row.rowid, c);
      }
    }
  }
}
