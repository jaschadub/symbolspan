/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * "Find every use of X" over all repos of the shared instance in one call.
 *
 * Every other read serves one repo, and its graph links names only inside that
 * repo: code that calls a class of another repo's library has no edge to it.
 * This lookup searches each repo's stored source for the text, so it also
 * finds imported names, event names and URL paths. Files pushed without their
 * source are covered by what the graph kept of them: definitions, imports,
 * and references by name.
 *
 * Reads go straight to a short-lived store per repo. A full CodeGraph would
 * load every repo's search index into memory.
 */

import type { Node } from '../types';
import type { RepoInfo } from './repo-router';
import { isTestFile } from '../search/query-utils';
import { CONFIG_LEAF_LANGUAGES } from '../utils';
import { PRIVATE_MODE_KEY, configuredPrivateLevel, recordedPrivateLevel, stricterLevel } from '../private-mode';

/** A line of code recorded in the graph, for files without stored source. */
export interface RecordedUse {
  filePath: string;
  line: number;
  name: string;
  kind: string;
}

/** The slice of SpannerStore this module needs (fakeable in tests). */
export interface UsesStore {
  /** Files whose stored source contains `text`, and how many files have none. */
  findFilesContaining(text: string): Promise<{ paths: string[]; withoutSource: number }>;
  getFileContents(paths: readonly string[]): Promise<Map<string, string>>;
  getNodesByFilePaths(paths: string[]): Promise<Node[]>;
  findRecordedUses(text: string): Promise<RecordedUse[]>;
  getMetadata(key: string): Promise<string | null>;
  close(): Promise<void>;
}

export interface UseLine {
  line: number;
  /** Trimmed source, or how the graph recorded the line when it has no source. */
  text: string;
  /** Innermost function, method or type around the line. */
  within: string | null;
  defines: boolean;
}

export interface UsesInFile {
  path: string;
  lines: UseLine[];
}

export interface UsesInRepo {
  repoId: string;
  files: UsesInFile[];
  /** Test and example files left out of `files`. */
  testFiles: number;
  /** Matching files past MAX_FILES_READ, whose lines were not read. */
  unreadFiles: number;
  /** Indexed files without stored source. */
  withoutSource: number;
  /** Set when the repo could not be searched. */
  error?: string;
}

/** Repos read at once: each one takes connections on a YugabyteDB node. */
const CONCURRENCY = 8;
/** Matching files per repo whose source is fetched. */
const MAX_FILES_READ = 200;
const REPO_TIMEOUT_MS = 30_000;
const MAX_LINE_CHARS = 160;
const MAX_OUTPUT_CHARS = 16_000;
/** Ceiling for one repo among several, so that the repo that defines a library
 *  does not bury the ones that use it. */
const MAX_REPO_CHARS = 3_000;

/** Whole-word test: "get" must not match "get_all" or "target". Ends of the
 *  text that are not word characters ("/v3/") match anywhere. */
export function matcherFor(text: string): (line: string) => boolean {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const word = /[\p{L}\p{N}_]/u;
  const before = word.test(text[0]!) ? '(?<![\\p{L}\\p{N}_])' : '';
  const after = word.test(text[text.length - 1]!) ? '(?![\\p{L}\\p{N}_])' : '';
  const re = new RegExp(before + escaped + after, 'u');
  return (line) => re.test(line);
}

/** Files whose lines are `key: value`, where the value may be a secret. Like the
 *  other lookups, this one gives the place and never the line itself. */
function isConfigFile(path: string, nodes: Node[]): boolean {
  return /\.(ya?ml|properties)$/i.test(path) || nodes.some((n) => CONFIG_LEAF_LANGUAGES.has(n.language));
}

const CONTAINER_KINDS = new Set(['function', 'method', 'class', 'struct', 'interface', 'trait', 'protocol', 'enum', 'component']);

function innermost(nodes: Node[], line: number): Node | null {
  let best: Node | null = null;
  for (const n of nodes) {
    if (!CONTAINER_KINDS.has(n.kind) || n.startLine > line || n.endLine < line) continue;
    if (!best || n.endLine - n.startLine < best.endLine - best.startLine) best = n;
  }
  return best;
}

function groupBy<T>(items: Iterable<T>, key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

async function searchRepo(store: UsesStore, repoId: string, text: string, tests: boolean, isPrivate: boolean): Promise<UsesInRepo> {
  // One query at a time: a second one in parallel would open a second
  // connection, and connecting takes longer than the queries.
  const matches = matcherFor(text);
  const { paths, withoutSource } = await store.findFilesContaining(text);
  const recorded = withoutSource > 0 ? (await store.findRecordedUses(text)).filter((u) => matches(u.name)) : [];
  const withSource = new Set(paths);
  const recordedByFile = groupBy(recorded.filter((u) => !withSource.has(u.filePath)), (u) => u.filePath);

  // Substring hits can still fail the whole-word test, so test files are
  // counted only after their source is read, like the others.
  const ordered = [...paths].sort((a, b) => Number(isTestFile(a)) - Number(isTestFile(b)) || a.localeCompare(b));
  const read = ordered.slice(0, MAX_FILES_READ);
  const bodies = await store.getFileContents(read);
  const nodesByFile = groupBy(await store.getNodesByFilePaths(read), (n) => n.filePath);

  const files: UsesInFile[] = [];
  for (const path of read) {
    const inFile = nodesByFile.get(path) ?? [];
    const hidden = isPrivate ? '(private repo, line not shown)'
      : isConfigFile(path, inFile) ? '(config file, line not shown)'
      : null;
    const lines: UseLine[] = [];
    (bodies.get(path) ?? '').split('\n').forEach((source, i) => {
      if (!matches(source)) return;
      const line = i + 1;
      lines.push({
        line,
        text: hidden ?? source.trim().slice(0, MAX_LINE_CHARS),
        within: innermost(inFile, line)?.qualifiedName ?? null,
        defines: inFile.some((n) => n.name === text && n.startLine === line && n.kind !== 'import' && n.kind !== 'file'),
      });
    });
    if (lines.length > 0) files.push({ path, lines });
  }
  for (const [path, uses] of recordedByFile) {
    const byLine = new Map(uses.map((u) => [u.line, u]));
    files.push({
      path,
      lines: [...byLine.values()].sort((a, b) => a.line - b.line).map((u) => ({
        line: u.line, text: `${u.kind} ${u.name}`.slice(0, MAX_LINE_CHARS), within: null, defines: false,
      })),
    });
  }
  const shown = tests ? files : files.filter((f) => !isTestFile(f.path));
  return {
    repoId,
    files: shown,
    testFiles: files.length - shown.length,
    unreadFiles: ordered.length - read.length,
    withoutSource,
  };
}

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms / 1000}s`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Search every given repo for each text; one result list per text. A repo that
 *  fails is reported in its own entry, so one bad repo neither hides the others
 *  nor passes for "no uses". */
export async function findUsesAcrossRepos(opts: {
  repos: RepoInfo[];
  openStore: (repo: RepoInfo) => Promise<UsesStore>;
  texts: string[];
  tests?: boolean;
  timeoutMs?: number;
}): Promise<UsesInRepo[][]> {
  const { repos, openStore, texts, tests = false, timeoutMs = REPO_TIMEOUT_MS } = opts;
  const results = texts.map((): UsesInRepo[] => []);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, repos.length) }, async () => {
    while (next < repos.length) {
      const repo = repos[next++]!;
      const { repoId } = repo;
      let store: UsesStore | undefined;
      try {
        store = await openStore(repo);
        // A private repo has no stored source, except for the moment between
        // turning it on and the end of the sync that removes it.
        const level = stricterLevel(
          configuredPrivateLevel(null) ?? 'off',
          recordedPrivateLevel(await store.getMetadata(PRIVATE_MODE_KEY))
        );
        for (const [i, text] of texts.entries()) {
          results[i]!.push(await withDeadline(searchRepo(store, repoId, text, tests, level !== 'off'), timeoutMs));
        }
      } catch (err) {
        const error = (err instanceof Error ? err.message : String(err)).split('\n')[0]!;
        for (const found of results) {
          if (found.some((r) => r.repoId === repoId)) continue; // searched before the failure
          found.push({ repoId, files: [], testFiles: 0, unreadFiles: 0, withoutSource: 0, error });
        }
      } finally {
        // Not awaited: closing waits for a query that missed the deadline.
        void store?.close().catch(() => undefined);
      }
    }
  }));
  for (const found of results) found.sort((a, b) => a.repoId.localeCompare(b.repoId));
  return results;
}

const DATA_FILE = /\.(ya?ml|json|toml|xml|properties|md|rst|txt)$/i;

const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

function renderRepo(repo: UsesInRepo, maxFiles: number, maxLines: number): string[] {
  const defines = repo.files.some((f) => f.lines.some((l) => l.defines));
  const out = [`${repo.repoId}${defines ? ' (defines it)' : ''}: ${plural(repo.files.length, 'file')}`];
  // Definitions first and data files last, so that a cut list keeps the code.
  const rank = (f: UsesInFile): number => (f.lines.some((l) => l.defines) ? 0 : DATA_FILE.test(f.path) ? 2 : 1);
  const ordered = [...repo.files].sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
  for (const file of ordered.slice(0, maxFiles)) {
    out.push(`  ${file.path}`);
    for (const l of file.lines.slice(0, maxLines)) {
      out.push(`    ${l.line}${l.within ? ` in ${l.within}` : ''}: ${l.text}`);
    }
    const rest = file.lines.slice(maxLines);
    if (rest.length > 0) {
      const at = rest.slice(0, 10).map((l) => l.line).join(', ');
      out.push(`    also on ${rest.length === 1 ? 'line' : 'lines'} ${at}${rest.length > 10 ? ` and ${rest.length - 10} more` : ''}`);
    }
  }
  if (ordered.length > maxFiles) out.push(`  … ${plural(ordered.length - maxFiles, 'more file')} not shown`);
  if (repo.testFiles > 0) out.push(`  left out: ${plural(repo.testFiles, 'test or example file')}`);
  if (repo.unreadFiles > 0) out.push(`  … ${plural(repo.unreadFiles, 'more matching file')} not read`);
  return out;
}

/** Files and lines shown for a repo, from most to least detail. */
const DETAIL: Array<[files: number, lines: number]> = [[200, 8], [40, 5], [20, 3], [10, 2], [5, 1], [2, 1], [0, 0]];

/** The most detail that fits in `budget`, and whether files were left out. */
function fitRepo(repo: UsesInRepo, budget: number): { text: string; cut: boolean } {
  let text = '';
  let cut = false;
  for (const [maxFiles, maxLines] of DETAIL) {
    text = renderRepo(repo, maxFiles, maxLines).join('\n');
    cut = repo.files.length > maxFiles;
    if (text.length <= budget) break;
  }
  return { text, cut };
}

/** One section per text, sharing the output limit. */
export function renderUses(texts: string[], results: UsesInRepo[][]): string {
  return texts.map((text, i) => renderText(text, results[i]!, MAX_OUTPUT_CHARS / texts.length)).join('\n\n---\n\n');
}

function renderText(text: string, results: UsesInRepo[], maxChars: number): string {
  const searched = results.filter((r) => !r.error);
  const failed = results.filter((r) => r.error);
  const hits = searched.filter((r) => r.files.length > 0);
  const testsOnly = searched.filter((r) => r.files.length === 0 && (r.testFiles > 0 || r.unreadFiles > 0));
  const files = hits.reduce((n, r) => n + r.files.length, 0);

  const head = searched.length === 0
    ? `"${text}" could not be looked up in any repo.`
    : hits.length > 0
    ? `"${text}" is in ${plural(files, 'file')} of ${plural(hits.length, 'repo')} (${searched.length} searched).`
    : `"${text}" is not in the non-test code of the ${plural(searched.length, 'repo')} searched.`;

  const tail: string[] = [];
  if (testsOnly.length > 0) tail.push(`Only in test or example files: ${testsOnly.map((r) => r.repoId).join(', ')}.`);
  const noSource = searched.filter((r) => r.withoutSource > 0);
  if (noSource.length > 0) {
    tail.push(
      `Some files have no stored source, so only imports, definitions and calls were checked there, not strings: ` +
      `${noSource.map((r) => `${r.repoId} (${r.withoutSource})`).join(', ')}.`
    );
  }
  if (failed.length > 0) {
    tail.push(`NOT searched, uses there are unknown: ${failed.map((r) => `${r.repoId} (${r.error})`).join('; ')}.`);
  }

  const budget = hits.length > 1 ? Math.min(MAX_REPO_CHARS, maxChars / hits.length) : maxChars;
  const fitted = hits.map((r) => fitRepo(r, budget));
  if (fitted.some((f) => f.cut)) {
    tail.push('Some lists are cut, as marked. Search one repo at a time with `repo`, or a longer text, to see the rest.');
  }
  if (failed.length === 0 && noSource.length === 0 && searched.every((r) => r.unreadFiles === 0)) {
    tail.push('This covers the source of every indexed file in those repos, so no other repo needs checking.');
  }
  return [head, fitted.map((f) => f.text).join('\n\n'), tail.join('\n')].filter(Boolean).join('\n\n');
}
