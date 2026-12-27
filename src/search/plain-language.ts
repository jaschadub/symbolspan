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
 * words and stems them (word-index.ts). It ranks in two steps:
 *
 *   1. The index finds the files whose symbols match (names, signatures, doc
 *      comments, paths). It reads only the `nodes` table, never function
 *      bodies, so it holds nothing that private mode removed.
 *   2. Those files are scored with a weighted sum of features (FEATURES). When
 *      the caller can hand over their text, the text counts too. It is read for
 *      this one question and not stored.
 *
 * The weights are fitted on questions with known answers, see
 * benchmarks/plain-language-search. The path rules follow Semble
 * (https://github.com/MinishLab/semble, MIT License, Copyright (c) 2026 Thomas
 * van Dongen).
 */

import * as path from 'path';
import type { SqliteDatabase } from '../db/sqlite-adapter';
import { matchBodies, type BodyMatch } from './body-match';
import { stem } from './stem';
import { SKIPPED_KINDS, WordIndex, splitWords } from './word-index';
import { isTestFile, isDistinctiveIdentifier } from './query-utils';

const STOP_WORDS = new Set((
  'a an and are as at be by do does for from has have how i if in is it its not of on or the to was ' +
  'what when where which who why with that this can'
).split(' '));

const DEFINITION_KINDS = [
  'class', 'interface', 'struct', 'trait', 'protocol', 'enum', 'type_alias',
  'function', 'method', 'component', 'module', 'namespace',
];

const TYPE_KINDS = new Set(['class', 'interface', 'struct', 'trait', 'protocol', 'enum', 'type_alias', 'component', 'module', 'namespace']);
const NAMELESS_KINDS = new Set(['file', 'variable', ...SKIPPED_KINDS]);

/** How many matching symbols are looked at, and how many of their files are scored. */
const CANDIDATES = 400;
const POOL_FILES = 100;
const PATH_WEIGHT = 3;
const SAME_FILE_DECAY = 0.3;

/** What a file is scored by. Each is between 0 and 1, apart from the last two. */
export const FEATURES = [
  'symbolSum', 'symbolBest', 'nameWords', 'typeName', 'functionName', 'bigName',
  'stem', 'stemWords', 'stemCovered', 'folder', 'folderWords', 'path',
  'test', 'compat', 'init', 'typings',
  'text', 'chunk', 'chunkSum', 'head',
  'definition', 'namedPath',
] as const;
export type Features = Record<(typeof FEATURES)[number], number>;
type Weights = Partial<Features>;

/** Fitted without and with the text of the files. The questions name no paths, so `namedPath` is set by hand. */
const GRAPH_WEIGHTS: Weights = {
  symbolSum: 0.84, symbolBest: 3.2, nameWords: 0.91, typeName: -0.84, functionName: 0.66, bigName: 2.1,
  stem: 0.3, stemWords: -0.89, stemCovered: 1.18, folder: 0.28, folderWords: 1.38, path: -0.67,
  test: -3.31, compat: -0.76, init: -0.97, typings: -0.11,
  definition: 1.85, namedPath: 4,
};
const TEXT_WEIGHTS: Weights = {
  symbolSum: 1.02, symbolBest: 1.28, nameWords: 0.55, typeName: -0.53, functionName: 0.58, bigName: 1.85,
  stem: 0.35, stemWords: -0.56, stemCovered: 1.28, folder: 0.78, folderWords: 1.42, path: -0.34,
  test: -2.88, compat: -0.69, init: -0.72, typings: -0.05,
  text: 1.74, chunk: 2.13, chunkSum: -0.4, head: 1.49,
  definition: 1.77, namedPath: 4,
};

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

/** The stems a question asks for, all equally rare. */
export function questionTerms(query: string): Map<string, number> {
  return new Map(contentWords(query).map((w) => [stem(w), 1]));
}

const words = (text: string): string[] => splitWords(text).toLowerCase().split(' ').filter(Boolean);
const samePrefix = (a: string, b: string): boolean =>
  a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));
const share = (some: string[], others: string[]): number =>
  some.length === 0 ? 0 : some.filter((a) => others.some((b) => samePrefix(a, b))).length / some.length;

export interface PlainLanguageFilter { kinds?: string[]; languages?: string[] }

/** The text of files by path. A file that is missing here has no text to read. */
export type Bodies = ReadonlyMap<string, string>;

interface PoolFile {
  path: string;
  features: Features;
  /** Matching symbols, best first. */
  symbols: Array<{ rowid: number; score: number }>;
}

interface Pool {
  key: string;
  files: PoolFile[];
  /** Stem → how rare it is. */
  terms: Map<string, number>;
}

/** Weighted share of the question that a name covers, balanced with how much else the name says. */
function nameMatch(name: string[], terms: Map<string, number>, total: number, unknown: number): { f1: number; share: number } {
  let hit = 0;
  let all = 0;
  for (const w of new Set(name)) {
    const weight = terms.get(w);
    if (weight !== undefined) hit += weight;
    all += weight ?? unknown;
  }
  if (hit === 0) return { f1: 0, share: 0 };
  const recall = hit / total;
  const precision = hit / all;
  return { f1: (2 * precision * recall) / (precision + recall), share: recall };
}

export class PlainLanguageIndex {
  private readonly index: WordIndex;
  private pool: Pool | null = null;

  constructor(private readonly db: SqliteDatabase) {
    this.index = new WordIndex(db);
  }

  /** The files worth reading for this question, likeliest first. */
  candidateFiles(query: string, filter: PlainLanguageFilter = {}): string[] {
    return this.collect(query, filter).files.map((f) => f.path);
  }

  /** Row ids of `nodes`, best first. The best has score 1, and scores multiply. */
  search(query: string, filter: PlainLanguageFilter = {}, bodies?: Bodies): Array<{ rowid: number; score: number }> {
    const scored = this.scoreFiles(query, filter, bodies);
    const top = Math.max(...scored.map((f) => f.score));
    return scored
      .flatMap(({ file, score }) =>
        // One file must not fill the list: each further hit in it counts less.
        file.symbols.map((s, i) => ({ rowid: s.rowid, score: Math.exp(score - top) * SAME_FILE_DECAY ** i })))
      .sort((a, b) => b.score - a.score || a.rowid - b.rowid);
  }

  /** The features of every candidate file, for fitting the weights. */
  explain(query: string, filter: PlainLanguageFilter = {}, bodies?: Bodies): Array<{ path: string; score: number; features: Features }> {
    return this.scoreFiles(query, filter, bodies)
      .map(({ file, score, features }) => ({ path: file.path, score, features }))
      .sort((a, b) => b.score - a.score);
  }

  private scoreFiles(query: string, filter: PlainLanguageFilter, bodies?: Bodies) {
    const pool = this.collect(query, filter);
    const matches = bodies?.size ? matchBodies(pool.files.map((f) => f.path), bodies, pool.terms) : null;
    const weights = matches ? TEXT_WEIGHTS : GRAPH_WEIGHTS;
    return pool.files.map((file) => {
      const text: BodyMatch | undefined = matches?.get(file.path);
      const features = text ? { ...file.features, ...text } : file.features;
      let score = 0;
      for (const name of FEATURES) score += (weights[name] ?? 0) * features[name];
      return { file, score, features };
    });
  }

  private collect(query: string, filter: PlainLanguageFilter): Pool {
    if (this.index.refresh()) this.pool = null;
    const { symbols } = this.index;
    const key = JSON.stringify([query, filter]);
    if (this.pool?.key === key) return this.pool;

    const asked = contentWords(query);
    const terms = new Map<string, number>();
    const count = this.db.prepare('SELECT count(*) AS n FROM plain_words WHERE plain_words MATCH ?');
    for (const w of asked) {
      const n = (count.get(`body:"${w}"`) as { n: number }).n;
      terms.set(stem(w), Math.log(1 + (symbols - n + 0.5) / (n + 0.5)));
    }
    const pool: Pool = { key, files: [], terms };
    this.pool = pool;
    if (asked.length === 0) return pool;

    const files = new Map<string, PoolFile>();
    const add = (path: string, rowid: number, score: number): PoolFile => {
      let file = files.get(path);
      if (!file) {
        file = { path, features: Object.fromEntries(FEATURES.map((f) => [f, 0])) as Features, symbols: [] };
        files.set(path, file);
      }
      const known = file.symbols.find((s) => s.rowid === rowid);
      if (known) known.score = Math.max(known.score, score);
      else file.symbols.push({ rowid, score });
      return file;
    };

    const matches = this.matchWords(asked, filter);
    const best = matches[0]?.score || 1;
    for (const m of matches) {
      if (!files.has(m.filePath) && files.size >= POOL_FILES) continue;
      const { features } = add(m.filePath, m.rowid, m.score / best);
      features.symbolSum += m.score / best;
      features.symbolBest = Math.max(features.symbolBest, m.score / best);
    }
    // The question names a folder or file: what matches in there comes first.
    for (const under of namedPaths(query)) {
      const rows = this.matchWords(asked, filter, under);
      for (const r of rows) {
        const { features } = add(r.filePath, r.rowid, r.score / best);
        features.namedPath = Math.max(features.namedPath, r.score / rows[0]!.score);
      }
    }
    // "how extractors implement FromRequest": the definition of FromRequest is likely the answer.
    for (const d of this.namedDefinitions(query, filter)) {
      const { features } = add(d.filePath, d.rowid, 2);
      features.definition = Math.max(features.definition, d.score);
    }

    const topSum = Math.max(1e-9, ...[...files.values()].map((f) => f.features.symbolSum));
    for (const file of files.values()) {
      file.symbols.sort((a, b) => b.score - a.score || a.rowid - b.rowid);
      file.features.symbolSum /= topSum;
      this.nameFeatures(file, asked, terms, asksForTests(query));
    }
    pool.files = [...files.values()];
    return pool;
  }

  /** What the names in a file, its own name and its folder have in common with the question. */
  private nameFeatures(file: PoolFile, asked: string[], terms: Map<string, number>, wantsTests: boolean): void {
    const f = file.features;
    const total = [...terms.values()].reduce((a, b) => a + b, 0) || 1;
    // A word the question lacks weighs as much as a fairly rare one.
    const unknown = Math.log(1 + this.index.symbols) * 0.6;
    const stems = (list: string[]) => list.map(stem);

    const found = new Set<string>();
    this.readNames ??= this.db.prepare('SELECT kind, name, end_line - start_line AS lines FROM nodes WHERE file_path = ?');
    for (const n of this.readNames.all(file.path) as Array<{ kind: string; name: string; lines: number }>) {
      if (NAMELESS_KINDS.has(n.kind)) continue;
      const name = stems(words(n.name).slice(0, 12));
      const { f1 } = nameMatch(name, terms, total, unknown);
      if (f1 === 0) continue;
      for (const w of name) if (terms.has(w)) found.add(w);
      const kind = TYPE_KINDS.has(n.kind) ? 'typeName' : 'functionName';
      f[kind] = Math.max(f[kind], f1);
      f.bigName = Math.max(f.bigName, f1 * Math.min(1, Math.log1p(n.lines) / 6));
    }
    f.nameWords = [...found].reduce((sum, w) => sum + terms.get(w)!, 0) / total;

    const { name, dir } = path.posix.parse(file.path);
    const stemWords = words(name);
    const folder = words(path.posix.basename(dir));
    const own = nameMatch(stems(stemWords), terms, total, unknown);
    f.stem = own.f1;
    f.stemWords = own.share;
    f.stemCovered = share(stemWords, asked);
    f.folder = nameMatch(stems(folder), terms, total, unknown).f1;
    f.folderWords = share(asked, folder);
    f.path = nameMatch(stems(words(dir)), terms, total, unknown).share;

    const p = file.path.toLowerCase();
    f.test = !wantsTests && isTestFile(file.path) ? 1 : 0;
    f.compat = /(?:^|\/)(?:_?compat|legacy|deprecated|examples?|vendor|third_party)\//.test(p) ? 1 : 0;
    f.init = /(?:^|\/)(?:__init__\.py|package-info\.java)$/.test(p) ? 1 : 0;
    f.typings = p.endsWith('.d.ts') ? 1 : 0;
  }

  private readNames: ReturnType<SqliteDatabase['prepare']> | null = null;

  private filterSql({ kinds, languages }: PlainLanguageFilter): { sql: string; params: string[] } {
    let sql = '';
    if (kinds?.length) sql += ` AND nodes.kind IN (${kinds.map(() => '?').join(',')})`;
    if (languages?.length) sql += ` AND nodes.language IN (${languages.map(() => '?').join(',')})`;
    return { sql, params: [...(kinds ?? []), ...(languages ?? [])] };
  }

  private matchWords(asked: string[], filter: PlainLanguageFilter, under?: string): Match[] {
    const { sql, params } = this.filterSql(filter);
    const inPath = under ? ' AND instr(nodes.file_path, ?) > 0' : '';
    return this.db.prepare(
      `SELECT nodes.rowid AS rowid, nodes.file_path AS filePath, -bm25(plain_words, 1.0, ${PATH_WEIGHT}.0) AS score
       FROM plain_words JOIN nodes ON nodes.rowid = plain_words.rowid
       WHERE plain_words MATCH ?${sql}${inPath} ORDER BY score DESC, nodes.rowid LIMIT ${CANDIDATES}`
    ).all(asked.map((w) => `"${w}"`).join(' OR '), ...params, ...(under ? [under] : [])) as Match[];
  }

  /** Definitions of the identifiers in the question, higher in a file of the same name. */
  private namedDefinitions(query: string, filter: PlainLanguageFilter): Match[] {
    const names = [...new Set(query.match(/[A-Za-z_$][\w$]*/g) ?? [])].filter(isDistinctiveIdentifier).slice(0, 8);
    if (names.length === 0) return [];
    const { sql, params } = this.filterSql(filter);
    const read = this.db.prepare(
      `SELECT rowid, file_path AS filePath FROM nodes
       WHERE name = ? AND kind IN (${DEFINITION_KINDS.map((k) => `'${k}'`).join(', ')})${sql} ORDER BY rowid LIMIT 50`
    );
    const plain = (s: string) => s.replace(/_/g, '').toLowerCase();
    return names.flatMap((name) => (read.all(name, ...params) as Array<Omit<Match, 'score'>>)
      .map((row) => ({ ...row, score: plain(path.posix.parse(row.filePath).name) === plain(name) ? 1.5 : 1 })));
  }
}

interface Match { rowid: number; filePath: string; score: number }
