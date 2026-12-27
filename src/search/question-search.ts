/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Search that also reads the text of the likeliest files, for questions in
 * plain words. The ranking itself is in plain-language.ts.
 */

import * as fs from 'fs';
import type { GraphStore } from '../db/driver';
import type { SearchOptions, SearchResult } from '../types';
import { validatePathWithinRoot } from '../utils';
import { bestChunk, headComments } from './body-match';
import { questionTerms, type Bodies } from './plain-language';
import { loadSearchModel, type SearchModel } from './search-model';

/** Longer files are generated code or data. */
const MAX_FILE_BYTES = 1_000_000;

export interface BodySource {
  /** Where the repository may be checked out. */
  projectRoot(): string;
  /** Text stored with the graph, for files that are not on disk. */
  stored(paths: string[]): Promise<Map<string, string>>;
  /** Private mode: no file may be read. */
  isPrivate(): Promise<boolean>;
}

async function readBodies(source: BodySource, paths: string[]): Promise<Bodies> {
  const bodies = new Map<string, string>();
  if (paths.length === 0 || await source.isPrivate()) return bodies;
  const missing: string[] = [];
  await Promise.all(paths.map(async (p) => {
    const file = validatePathWithinRoot(source.projectRoot(), p);
    try {
      if (!file) return;
      if ((await fs.promises.stat(file)).size <= MAX_FILE_BYTES) bodies.set(p, await fs.promises.readFile(file, 'utf-8'));
    } catch {
      missing.push(p);
    }
  }));
  if (missing.length > 0) for (const [p, text] of await source.stored(missing)) bodies.set(p, text);
  return bodies;
}

export async function searchWithBodies(
  store: GraphStore, source: BodySource, query: string, options: SearchOptions = {},
): Promise<SearchResult[]> {
  const paths = await store.questionFiles(query, options);
  if (paths.length === 0) return store.searchNodes(query, options);
  const bodies = await readBodies(source, paths);
  if (bodies.size === 0) return store.searchNodes(query, options);
  const model = await loadSearchModel();
  if (!model) return store.searchNodes(query, { ...options, bodies });
  // The model may bring up a file that the limit would cut off.
  const limit = options.limit ?? 100;
  const results = await store.searchNodes(query, { ...options, bodies, limit: Math.max(limit, 50) });
  return (await rerank(store, model, query, results, bodies)).slice(0, limit);
}

/** How many files the model compares, and how much its two scores count. */
const RERANKED_FILES = 10;
const OUTLINE_WEIGHT = 1;
const PART_WEIGHT = 2;

/** Compare the best files with the question by meaning: what they are for, and their best part. */
async function rerank(
  store: GraphStore, model: SearchModel, query: string, results: SearchResult[], bodies: Bodies,
): Promise<SearchResult[]> {
  const files = [...new Set(results.map((r) => r.node.filePath))].filter((p) => bodies.has(p)).slice(0, RERANKED_FILES);
  if (files.length < 2) return results;
  const terms = questionTerms(query);
  const outlines = await Promise.all(files.map(async (p) => {
    const names = (await store.getNodesByFile(p))
      .filter((n) => !['file', 'variable', 'import', 'export', 'parameter'].includes(n.kind)).map((n) => n.name);
    return `${p}\n${headComments(bodies.get(p)!)}\n${[...new Set(names)].join(', ').slice(0, 700)}`;
  }));
  const parts = files.map((p) => `${p}\n${bestChunk(bodies.get(p)!, terms)}`);
  const scores = await model.score(query, [...outlines, ...parts]);
  const outline = spread(scores.slice(0, files.length));
  const part = spread(scores.slice(files.length));
  const factor = new Map(files.map((p, i) => [p, Math.exp(OUTLINE_WEIGHT * outline[i]! + PART_WEIGHT * part[i]!)]));
  return results
    .map((r) => ({ ...r, score: r.score * (factor.get(r.node.filePath) ?? 1) }))
    .sort((a, b) => b.score - a.score);
}

/** From 0 for the lowest to 1 for the highest. */
function spread(values: number[]): number[] {
  const low = Math.min(...values);
  const range = Math.max(...values) - low || 1;
  return values.map((v) => (v - low) / range);
}
