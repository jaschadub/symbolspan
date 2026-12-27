/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * How well the text of a few files matches a question (BM25), read for one
 * question and forgotten afterwards.
 */

import { stem } from './stem';

export interface BodyMatch {
  /** The whole file, its best part, the sum over its parts, and its first comments. */
  text: number;
  chunk: number;
  chunkSum: number;
  head: number;
}

/** More of a file than this is not read: it is generated, or data. */
const MAX_CHARS = 400_000;
const CHUNK_CHARS = 1500;
const HEAD_CHARS = 700;
const K1 = 1.2;
const B = 0.75;

interface Counts { length: number; hits: number[] }

const isUpper = (c: number) => c >= 65 && c <= 90;
const isLower = (c: number) => c >= 97 && c <= 122;
const isDigit = (c: number) => c >= 48 && c <= 57;

/** Counts words, splitting camelCase as splitWords does, without building strings for words that cannot match. */
class WordCounter {
  private readonly known = new Map<string, number>();
  private readonly initials = new Set<number>();
  readonly size: number;

  constructor(private readonly stems: string[]) {
    this.size = stems.length;
    for (const s of stems) this.initials.add(s.charCodeAt(0));
  }

  count(text: string, from = 0, to = text.length): Counts {
    const hits = new Array<number>(this.size).fill(0);
    let length = 0;
    let i = from;
    while (i < to) {
      const c = text.charCodeAt(i);
      if (!(isLower(c) || isUpper(c) || isDigit(c) || (c > 127 && /[\p{L}\p{N}]/u.test(text[i]!)))) {
        i++;
        continue;
      }
      const start = i++;
      let upper = isUpper(c);
      while (i < to) {
        const d = text.charCodeAt(i);
        if (isUpper(d)) {
          // "HTTPServer" is "HTTP Server": the last capital starts the next word.
          if (!upper) break;
          if (i + 1 < to && isLower(text.charCodeAt(i + 1))) break;
        } else if (isLower(d) || isDigit(d) || (d > 127 && /[\p{L}\p{N}]/u.test(text[i]!))) {
          upper = false;
        } else break;
        i++;
      }
      length++;
      if (this.initials.has(isUpper(c) ? c + 32 : c) || c > 127) {
        const term = this.lookup(text.slice(start, i).toLowerCase());
        if (term >= 0) hits[term]!++;
      }
    }
    return { length, hits };
  }

  private lookup(word: string): number {
    let at = this.known.get(word);
    if (at === undefined) this.known.set(word, at = this.stems.indexOf(stem(word)));
    return at;
  }
}

/** Offsets that split a text into parts of about CHUNK_CHARS, at line ends. */
export function chunkEnds(text: string): number[] {
  const end = Math.min(text.length, MAX_CHARS);
  const ends: number[] = [];
  let start = 0;
  while (start < end) {
    let stop = end;
    if (end - start > CHUNK_CHARS) {
      const line = text.lastIndexOf('\n', start + CHUNK_CHARS);
      stop = line > start ? line + 1 : start + CHUNK_CHARS;
    }
    ends.push(stop);
    start = stop;
  }
  return ends;
}

const COMMENT = /"""([\s\S]*?)"""|\/\*([\s\S]*?)\*\/|((?:^[ \t]*(?:\/\/|#(?!include|define|if|end|else|pragma))[^\n]*\n)+)/gm;

/** The first comments of a file, which often say what it is for, without the license. */
export function headComments(text: string): string {
  let out = '';
  for (const m of text.slice(0, 20_000).matchAll(COMMENT)) {
    const comment = m[1] ?? m[2] ?? m[3] ?? '';
    if (/copyright|licen[sc]e|permission|warrant/i.test(comment)) continue;
    out += ` ${comment.replace(/\s+/g, ' ')}`;
    if (out.length > HEAD_CHARS) break;
  }
  return out.trim().slice(0, HEAD_CHARS);
}

export function matchBodies(
  paths: string[], bodies: ReadonlyMap<string, string>, terms: ReadonlyMap<string, number>,
): Map<string, BodyMatch> {
  const counter = new WordCounter([...terms.keys()]);
  const rarity = [...terms.values()];
  const files = paths.filter((p) => bodies.has(p)).map((path) => {
    const body = bodies.get(path)!;
    const chunks: Counts[] = [];
    const whole: Counts = { length: 0, hits: new Array<number>(counter.size).fill(0) };
    let start = 0;
    for (const end of chunkEnds(body)) {
      const c = counter.count(body, start, end);
      chunks.push(c);
      whole.length += c.length;
      c.hits.forEach((n, i) => { whole.hits[i]! += n; });
      start = end;
    }
    return { path, whole, chunks, head: counter.count(headComments(body)) };
  });

  const mean = (list: Counts[]) => list.reduce((sum, c) => sum + c.length, 0) / (list.length || 1) || 1;
  const score = (c: Counts, average: number) => c.hits.reduce((sum, n, i) =>
    n === 0 ? sum : sum + (rarity[i]! * n * (K1 + 1)) / (n + K1 * (1 - B + (B * c.length) / average)), 0);
  const averages = {
    whole: mean(files.map((f) => f.whole)),
    chunk: mean(files.flatMap((f) => f.chunks)),
    head: mean(files.map((f) => f.head)),
  };

  const out = new Map<string, BodyMatch>();
  for (const f of files) {
    const parts = f.chunks.map((c) => score(c, averages.chunk));
    out.set(f.path, {
      text: score(f.whole, averages.whole),
      chunk: Math.max(0, ...parts),
      chunkSum: parts.reduce((a, b) => a + b, 0),
      head: score(f.head, averages.head),
    });
  }
  for (const key of ['text', 'chunk', 'chunkSum', 'head'] as const) {
    const top = Math.max(1e-9, ...[...out.values()].map((m) => m[key]));
    for (const m of out.values()) m[key] /= top;
  }
  return out;
}

/** The part of a file that matches the question best. */
export function bestChunk(text: string, terms: ReadonlyMap<string, number>): string {
  const counter = new WordCounter([...terms.keys()]);
  const rarity = [...terms.values()];
  let best = '';
  let top = -1;
  let start = 0;
  for (const end of chunkEnds(text)) {
    const { hits } = counter.count(text, start, end);
    const score = hits.reduce((sum, n, i) => sum + (n > 0 ? rarity[i]! * (1 + Math.log(n) / 4) : 0), 0);
    if (score > top) {
      top = score;
      best = text.slice(start, end);
    }
    start = end;
  }
  return best;
}
