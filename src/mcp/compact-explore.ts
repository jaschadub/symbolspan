/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Compact rendering for `symbolspan_explore` (the default).
 *
 * The full rendering fills up to ~24K characters with everything near the
 * query. Measured on large repos, that cost agents more context than it saved:
 * they made as many calls as with plain search, and each one was larger. This
 * renderer answers with the code the query asked for and points at the rest:
 *
 *   - bodies only for symbols the query named, the call path between them and,
 *     for a plain-language question, the best search hits;
 *   - long bodies and large types cut to their signature and the lines that
 *     lead to other relevant symbols, with every cut marked;
 *   - who uses the main symbols, by function and line, because "find every
 *     caller" needs locations and not bodies;
 *   - everything else as `name:line`.
 *
 * `SPANNERCG_EXPLORE_DETAIL=full` restores the full rendering.
 */

import type CodeGraph from '../index';
import type { Edge, Node, Subgraph } from '../types';
import type { SourceProvider } from './source-provider';
import { isTestFile } from '../search/query-utils';
import { isConfigLeafNode } from '../utils';

export function compactExploreEnabled(): boolean {
  return process.env.SPANNERCG_EXPLORE_DETAIL !== 'full';
}

/** Source characters per response. The other sections add up to ~2K. */
export const COMPACT_SOURCE_CHARS = 7000;
/** A body longer than this many lines is cut to the relevant ones. */
const LONG_BODY_LINES = 60;
const MAX_FILES = 6;
const USED_BY_SYMBOLS = 5;
const USED_BY_LOCATIONS = 12;
/** Subtypes are usually the whole answer to "what implements X". */
const SUBTYPE_LOCATIONS = 30;

const CALLABLE = new Set(['method', 'function', 'constructor', 'component']);
const TYPES = new Set(['class', 'struct', 'interface', 'trait', 'protocol', 'enum', 'type_alias']);
const USE_KINDS = new Set(['calls', 'instantiates', 'references', 'extends', 'implements']);

export interface CompactExploreInput {
  cg: CodeGraph;
  src: SourceProvider;
  query: string;
  subgraph: Subgraph;
  /** Files by relevance, best first. */
  sortedFiles: Array<[string, { nodes: Node[]; score: number }]>;
  /** Flow section text, and the ids of the call path it shows. */
  flowText: string;
  pathNodeIds: Set<string>;
  /** Definitions of the names in the query, most relevant ones only. */
  namedIds: Set<string>;
  maxFiles?: number;
  numberLines: (text: string, firstLine: number) => string;
  fileHeader: (path: string, suffix: string) => string;
}

interface Range { start: number; end: number }

/** Merge ranges that touch or are at most `gap` lines apart. */
export function mergeRanges(ranges: Range[], gap: number): Range[] {
  const out: Range[] = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + gap + 1) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

const rangesSize = (ranges: Range[], lines: string[]): number =>
  ranges.reduce((sum, r) => sum + lines.slice(r.start - 1, r.end).reduce((n, l) => n + l.length + 6, 0), 0);

export async function renderCompactExplore(input: CompactExploreInput): Promise<string> {
  const { cg, src, subgraph, pathNodeIds, namedIds } = input;
  const wantsTests = /\b(test|tests|testing|spec)\b/i.test(input.query);
  const maxFiles = input.maxFiles ?? MAX_FILES;
  const fileRank = new Map(input.sortedFiles.map(([p], i) => [p, i]));
  // Config values can be secrets, so they never become a body (#383).
  // A constant gets a body only when it is itself an answer to a question.
  const answers = new Set(subgraph.fileRanking ? subgraph.roots : []);
  const usable = (n: Node | undefined): n is Node =>
    !!n && n.startLine > 0 && !isConfigLeafNode(n)
    && (CALLABLE.has(n.kind) || TYPES.has(n.kind) || namedIds.has(n.id)
      || (answers.has(n.id) && (n.kind === 'constant' || n.kind === 'variable')))
    && n.kind !== 'import' && n.kind !== 'export' && n.kind !== 'file'
    && (wantsTests || pathNodeIds.has(n.id) || !isTestFile(n.filePath));

  // What gets a body: the call path, then what the query named, then search hits.
  const pathNodes = await cg.getNodesByIdsBatched([...pathNodeIds]);
  const roots = subgraph.roots.map((id) => subgraph.nodes.get(id)).filter(usable);
  const byFileRank = (a: Node, b: Node) =>
    (fileRank.get(a.filePath) ?? 1e6) - (fileRank.get(b.filePath) ?? 1e6);
  const named = [...namedIds].map((id) => subgraph.nodes.get(id)).filter(usable);
  const targets = new Map<string, Node>();
  // The best file for a question comes first, so that the size limit cannot drop it.
  const best = roots.find((n) => n.filePath === subgraph.fileRanking?.[0]);
  if (best) targets.set(best.id, best);
  for (const n of [...pathNodeIds].map((id) => pathNodes.get(id)).filter(usable)) targets.set(n.id, n);
  for (const n of named) targets.set(n.id, n);
  // A wrapper and the method it wraps often share a name, so a hit named in the
  // query counts as named. Other hits matter most when the query names little.
  const words = new Set(input.query.split(/[^\w$]+/));
  const hits = roots.filter((r) => !targets.has(r.id)).sort(byFileRank);
  const perName = new Map<string, number>();
  const sameName = hits.filter((r) => {
    if (!words.has(r.name)) return false;
    perName.set(r.name, (perName.get(r.name) ?? 0) + 1);
    return perName.get(r.name)! <= 2; // two of many same-named implementations are enough
  }).slice(0, 6);
  const others = hits.filter((r) => !sameName.includes(r)).slice(0, targets.size + sameName.length >= 3 ? 2 : 6);
  for (const n of [...sameName, ...others]) targets.set(n.id, n);

  const relevant = new Set([...targets.keys(), ...subgraph.roots, ...namedIds]);
  const outgoing = await cg.getEdgesForNodesBatched([...targets.keys()], 'outgoing');
  await src.prefetch([...new Set([...targets.values()].map((n) => n.filePath))]);

  const picked = new Map<string, { ranges: Range[]; names: string[]; cut: boolean }>();
  const notes: string[] = [];
  const noSource = new Map<string, Node[]>();
  const stale = new Set<string>();
  const skipped: Node[] = [];
  let used = 0;

  for (const n of targets.values()) {
    const body = await src.resolve(n.filePath);
    if (body.text === null) {
      noSource.set(n.filePath, [...(noSource.get(n.filePath) ?? []), n]);
      continue;
    }
    if (!body.rangesTrustworthy) { stale.add(n.filePath); continue; }
    const lines = body.text.split('\n');
    const end = Math.min(lines.length, Math.max(n.startLine, n.endLine));
    const { ranges, cut } = selectLines(n, end, outgoing.get(n.id) ?? [], relevant, subgraph);
    const existing = picked.get(n.filePath);
    if (!existing && picked.size >= maxFiles) { skipped.push(n); continue; }
    const merged = mergeRanges([...(existing?.ranges ?? []), ...ranges], 3);
    const cost = rangesSize(merged, lines) - (existing ? rangesSize(existing.ranges, lines) : 0);
    if (used + cost > COMPACT_SOURCE_CHARS && used > 0) { skipped.push(n); continue; }
    used += cost;
    picked.set(n.filePath, {
      ranges: merged,
      names: [...new Set([...(existing?.names ?? []), n.name])],
      cut: (existing?.cut ?? false) || cut,
    });
  }

  const out: string[] = [];
  if (input.flowText) out.push(input.flowText.replace(/^> Full source for these symbols is below.*$/gm, '').trimEnd(), '');

  // The symbols the query spells out first: "who calls X" is about X.
  const usedByOrder = [...targets.values()]
    .filter((n) => !pathNodeIds.has(n.id) || namedIds.has(n.id))
    .sort((a, b) => Number(words.has(b.name)) - Number(words.has(a.name)));
  const usedBy = await renderUsedBy(cg, usedByOrder, wantsTests);
  if (usedBy.length > 0) out.push('**Used by**', '', ...usedBy, '');

  // Config keys by name only, never their values (#383).
  const keys = subgraph.roots.map((id) => subgraph.nodes.get(id)).filter((n): n is Node => !!n && isConfigLeafNode(n));
  if (keys.length > 0) {
    out.push('**Config keys**', '', ...keys.slice(0, 8).map((n) => `- ${n.qualifiedName || n.name} (${n.filePath}:${n.startLine})`), '');
  }

  let anyCut = false;
  for (const [filePath, p] of [...picked].sort((a, b) => (fileRank.get(a[0]) ?? 1e6) - (fileRank.get(b[0]) ?? 1e6))) {
    const body = await src.resolve(filePath);
    const lines = (body.text ?? '').split('\n');
    anyCut = anyCut || p.cut;
    const lang = subgraph.nodes.get([...targets.values()].find((n) => n.filePath === filePath)!.id)?.language ?? '';
    out.push(input.fileHeader(filePath, p.names.join(', ')), '', '```' + lang);
    out.push(p.ranges.map((r) => input.numberLines(lines.slice(r.start - 1, r.end).join('\n'), r.start)).join('\n...\n'));
    out.push('```', '');
  }

  for (const [filePath, nodes] of noSource) {
    out.push(input.fileHeader(filePath, 'Symbols & Signatures, source not stored'), '');
    for (const n of nodes.slice(0, 12)) {
      out.push(`- ${n.name}:${n.startLine}-${n.endLine}${n.signature ? ` \`${n.signature.replace(/\s+/g, ' ').trim().slice(0, 200)}\`` : ''}`);
    }
    out.push('');
  }
  for (const filePath of stale) {
    notes.push(`⚠ \`${filePath}\` changed on disk after the last index sync, so its source is omitted and its line numbers in this response may be shifted. Read that file directly.`);
  }

  // Pointers: names and lines only, for a narrower follow-up query.
  const shown = new Set([...targets.keys()].filter((id) => !skipped.some((s) => s.id === id)));
  const more: string[] = [];
  const pointers = new Map<string, Node[]>();
  for (const n of skipped) pointers.set(n.filePath, [...(pointers.get(n.filePath) ?? []), n]);
  for (const [filePath, group] of input.sortedFiles) {
    if (pointers.size >= 6) break;
    if (!wantsTests && isTestFile(filePath)) continue;
    const rest = group.nodes.filter((n) => usable(n) && !shown.has(n.id) && !targets.has(n.id));
    if (rest.length > 0) pointers.set(filePath, [...(pointers.get(filePath) ?? []), ...rest]);
  }
  for (const [filePath, nodes] of pointers) {
    const names = [...new Set(nodes.map((n) => `${n.name}:${n.startLine}`))];
    // The best file for a question: name more of it, so a "which functions" answer is not cut short.
    const cap = filePath === subgraph.fileRanking?.[0] ? 20 : 6;
    more.push(`- ${filePath}: ${names.slice(0, cap).join(', ')}${names.length > cap ? `, +${names.length - cap}` : ''}`);
  }
  // A good match without definitions (a file that only re-exports) still deserves its name.
  const mentioned = new Set([...picked.keys(), ...noSource.keys(), ...stale, ...pointers.keys()]);
  const bare = (subgraph.fileRanking ?? []).slice(0, 5).filter((f) => !mentioned.has(f));
  if (bare.length > 0) more.unshift(`- ${bare.join(', ')}`);
  if (more.length > 0) out.push('**Related, not shown**', '', ...more, '');

  if (picked.size > 0) {
    notes.push(`Source above is verbatim, so do not read or grep it again.${anyCut ? ' `...` marks lines left out.' : ''} For another body, explore its exact name.`);
  }
  out.push(...notes.map((n) => `> ${n}`));
  return out.join('\n').trim();
}

/** The lines of a symbol worth showing: all of a short one, the relevant ones of a long one. */
function selectLines(
  n: Node, end: number, edges: Edge[], relevant: Set<string>, subgraph: Subgraph,
): { ranges: Range[]; cut: boolean } {
  const start = n.startLine;
  if (end - start + 1 <= (TYPES.has(n.kind) ? 25 : LONG_BODY_LINES)) return { ranges: [{ start, end }], cut: false };
  if (TYPES.has(n.kind)) {
    // A large type: its opening, then the declaration line of each relevant member.
    const members = [...subgraph.nodes.values()]
      .filter((m) => m.filePath === n.filePath && m.startLine > start && m.startLine <= end && relevant.has(m.id))
      .map((m) => ({ start: m.startLine, end: m.startLine }));
    return { ranges: mergeRanges([{ start, end: Math.min(end, start + 7) }, ...members.slice(0, 10)], 1), cut: true };
  }
  const calls = edges
    .filter((e) => e.kind !== 'contains' && e.line && e.line > start && e.line <= end)
    .sort((a, b) => Number(relevant.has(b.target)) - Number(relevant.has(a.target)));
  const ranges: Range[] = [{ start, end: Math.min(end, start + 9) }];
  const size = (rs: Range[]) => rs.reduce((s, r) => s + r.end - r.start + 1, 0);
  let merged = ranges;
  for (const e of calls) {
    const pad = relevant.has(e.target) ? 5 : 2;
    const next = mergeRanges([...merged, { start: Math.max(start, e.line! - pad), end: Math.min(end, e.line! + pad) }], 4);
    if (size(next) > LONG_BODY_LINES) continue;
    merged = next;
  }
  // No recorded calls inside: show the opening instead of ten bare lines.
  if (merged.length === 1 && merged[0]!.end <= start + 9) merged = [{ start, end: Math.min(end, start + LONG_BODY_LINES - 1) }];
  return { ranges: merged, cut: size(merged) < end - start + 1 };
}

/** `Type.method` for a method, else the plain name. */
function qualified(n: Node): string {
  const parts = (n.qualifiedName || n.name).split(/::|\./).filter(Boolean);
  return n.kind === 'method' && parts.length > 1 ? parts.slice(-2).join('.') : n.name;
}

/** One line per symbol: the functions that use it, with file and line. */
async function renderUsedBy(cg: CodeGraph, targets: Node[], wantsTests: boolean): Promise<string[]> {
  const symbols = targets.slice(0, USED_BY_SYMBOLS * 2);
  if (symbols.length === 0) return [];
  const incoming = await cg.getEdgesForNodesBatched(symbols.map((n) => n.id), 'incoming');
  const wanted = new Set<string>();
  for (const n of symbols) {
    for (const e of incoming.get(n.id) ?? []) if (USE_KINDS.has(e.kind)) wanted.add(e.source);
  }
  const sources = await cg.getNodesByIdsBatched([...wanted]);
  const out: string[] = [];
  for (const n of symbols) {
    if (out.length >= USED_BY_SYMBOLS) break;
    const uses = new Map<string, { node: Node; line: number; kind: string }>();
    let tests = 0;
    for (const e of incoming.get(n.id) ?? []) {
      const node = sources.get(e.source);
      if (!node || !USE_KINDS.has(e.kind) || node.id === n.id || uses.has(node.id)) continue;
      if (!wantsTests && isTestFile(node.filePath)) { tests++; continue; }
      uses.set(node.id, { node, line: e.line ?? node.startLine, kind: e.kind });
    }
    if (uses.size === 0) continue;
    const isSubtype = (k: string) => k === 'extends' || k === 'implements';
    const all = [...uses.values()].sort((a, b) => Number(isSubtype(b.kind)) - Number(isSubtype(a.kind)));
    const subtypes = all.filter((u) => isSubtype(u.kind)).length;
    const cap = Math.max(USED_BY_LOCATIONS, Math.min(subtypes, SUBTYPE_LOCATIONS));
    // Grouped by file, so a long path is written once.
    const byFile = new Map<string, string[]>();
    for (const u of all.slice(0, cap)) {
      const label = u.node.kind === 'file' ? `line ${u.line}` : `${u.node.name}:${u.line}${isSubtype(u.kind) ? ` (${u.kind})` : ''}`;
      byFile.set(u.node.filePath, [...(byFile.get(u.node.filePath) ?? []), label]);
    }
    const where = [...byFile].map(([f, l]) => `${f} ${l.join(', ')}`).join('; ');
    const extra = [all.length > cap ? `+${all.length - cap} more` : '', tests > 0 ? `${tests} in tests` : ''].filter(Boolean).join(', ');
    out.push(`- ${qualified(n)} (${n.filePath}:${n.startLine}): ${where}${extra ? ` (${extra})` : ''}`);
  }
  return out;
}
