/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * An optional small model that compares a question with a few pieces of code by
 * meaning. It runs on the CPU, in this process, and sends nothing anywhere.
 *
 * Reads LateOn-Code-edge (https://huggingface.co/lightonai/LateOn-Code-edge,
 * Apache 2.0) from the folder in SPANNERCG_SEARCH_MODEL and needs the
 * `onnxruntime-node` package. The model gives each token a vector. A piece of
 * code scores by how close its nearest token comes to each token of the
 * question ("late interaction").
 */

import * as fs from 'fs';
import * as path from 'path';
import { logWarn } from '../errors';

interface Tensor { data: Float32Array; dims: readonly number[] }
interface Session { run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>>; outputNames: readonly string[] }
interface Runtime {
  InferenceSession: { create(file: string, options?: object): Promise<Session> };
  Tensor: new (type: 'int64', data: BigInt64Array, dims: number[]) => unknown;
}

/** Longer pieces are cut. */
const MAX_TOKENS = 384;
const BATCH = 5;

/** The byte-level BPE tokenizer in a `tokenizer.json`. */
export class BytePairTokenizer {
  private readonly vocab: Map<string, number>;
  private readonly ranks = new Map<string, number>();
  private readonly byteChars: string[] = [];
  private readonly cache = new Map<string, number[]>();

  constructor(json: { model: { vocab: Record<string, number>; merges: Array<[string, string] | string> } }) {
    this.vocab = new Map(Object.entries(json.model.vocab));
    json.model.merges.forEach((m, i) => this.ranks.set(typeof m === 'string' ? m : `${m[0]} ${m[1]}`, i));
    // GPT-2 writes each byte as a printable character; the others move past U+0100.
    let moved = 0;
    for (let b = 0; b < 256; b++) {
      const printable = (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || (b >= 174 && b <= 255);
      this.byteChars.push(String.fromCharCode(printable ? b : 256 + moved++));
    }
  }

  encode(text: string): number[] {
    const out: number[] = [];
    const pieces = text.normalize('NFC')
      .matchAll(/'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu);
    for (const [piece] of pieces) out.push(...this.encodePiece(piece));
    return out;
  }

  private encodePiece(piece: string): number[] {
    const known = this.cache.get(piece);
    if (known) return known;
    let parts = [...Buffer.from(piece, 'utf-8')].map((b) => this.byteChars[b]!);
    while (parts.length > 1) {
      let at = -1;
      let lowest = Infinity;
      for (let i = 0; i + 1 < parts.length; i++) {
        const rank = this.ranks.get(`${parts[i]} ${parts[i + 1]}`);
        if (rank !== undefined && rank < lowest) {
          lowest = rank;
          at = i;
        }
      }
      if (at < 0) break;
      parts = [...parts.slice(0, at), parts[at]! + parts[at + 1]!, ...parts.slice(at + 2)];
    }
    const ids = parts.flatMap((p) => this.vocab.get(p) ?? []);
    if (this.cache.size > 50_000) this.cache.clear();
    this.cache.set(piece, ids);
    return ids;
  }
}

export class SearchModel {
  private constructor(
    private readonly runtime: Runtime,
    private readonly session: Session,
    private readonly tokenizer: BytePairTokenizer,
    private readonly special: { start: number; end: number; pad: number; question: number; code: number },
    /** Punctuation, which says nothing about a piece of code. */
    private readonly skipped: ReadonlySet<number>,
  ) {}

  static async load(dir: string): Promise<SearchModel> {
    let runtime: Runtime;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      runtime = require('onnxruntime-node') as Runtime;
    } catch {
      throw new Error('the search model needs the onnxruntime-node package (npm install -g onnxruntime-node)');
    }
    const json = JSON.parse(await fs.promises.readFile(path.join(dir, 'tokenizer.json'), 'utf-8')) as
      ConstructorParameters<typeof BytePairTokenizer>[0] & { added_tokens: Array<{ id: number; content: string }> };
    const id = (content: string): number => {
      const token = json.added_tokens.find((t) => t.content === content);
      if (!token) throw new Error(`tokenizer.json has no ${content} token: not a LateOn-Code model`);
      return token.id;
    };
    const skipped = new Set([...'!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~'].flatMap((c) => json.model.vocab[c] ?? []));
    const session = await runtime.InferenceSession.create(path.join(dir, 'model_int8.onnx'));
    return new SearchModel(runtime, session, new BytePairTokenizer(json), {
      start: id('[CLS]'), end: id('[SEP]'), pad: id('[MASK]'), question: id('[Q] '), code: id('[D] '),
    }, skipped);
  }

  /** How well each piece of code answers the question, at most 1. */
  async score(question: string, pieces: string[]): Promise<number[]> {
    const [asked] = await this.encode([question], this.special.question);
    const coded = await this.encode(pieces, this.special.code);
    return coded.map((piece) => {
      let sum = 0;
      for (const q of asked!) {
        let best = -1;
        for (const p of piece) {
          let dot = 0;
          for (let i = 0; i < q.length; i++) dot += q[i]! * p[i]!;
          if (dot > best) best = dot;
        }
        sum += best;
      }
      return sum / asked!.length;
    });
  }

  /** One vector of length 1 per token. */
  private async encode(texts: string[], prefix: number): Promise<Float32Array[][]> {
    const { start, end, pad, code } = this.special;
    // Indentation costs tokens and carries no meaning.
    const ids = texts.map((t) => [
      start, prefix, ...this.tokenizer.encode(t.toLowerCase().replace(/[ \t]+/g, ' ')).slice(0, MAX_TOKENS - 3), end,
    ]);
    const out: Float32Array[][] = texts.map(() => []);
    // Similar lengths together, so that little is spent on padding.
    const order = ids.map((_, i) => i).sort((a, b) => ids[a]!.length - ids[b]!.length);
    for (let at = 0; at < order.length; at += BATCH) {
      const batch = order.slice(at, at + BATCH);
      const width = Math.max(...batch.map((i) => ids[i]!.length));
      const input = new BigInt64Array(batch.length * width).fill(BigInt(pad));
      const mask = new BigInt64Array(batch.length * width);
      batch.forEach((i, row) => ids[i]!.forEach((token, col) => {
        input[row * width + col] = BigInt(token);
        mask[row * width + col] = 1n;
      }));
      const dims = [batch.length, width];
      const result = await this.session.run({
        input_ids: new this.runtime.Tensor('int64', input, dims),
        attention_mask: new this.runtime.Tensor('int64', mask, dims),
      });
      const { data, dims: shape } = result[this.session.outputNames[0]!]!;
      const size = shape[2]!;
      batch.forEach((i, row) => ids[i]!.forEach((token, col) => {
        if (prefix === code && this.skipped.has(token)) return;
        const from = (row * width + col) * size;
        const vector = data.slice(from, from + size);
        const norm = Math.hypot(...vector) || 1;
        out[i]!.push(vector.map((v) => v / norm));
      }));
    }
    return out;
  }
}

let loaded: { dir: string; model: Promise<SearchModel | null> } | null = null;

/** The model that SPANNERCG_SEARCH_MODEL names, or null. A folder that does not work is reported once. */
export function loadSearchModel(): Promise<SearchModel | null> {
  const dir = process.env.SPANNERCG_SEARCH_MODEL;
  if (!dir) return Promise.resolve(null);
  if (loaded?.dir !== dir) {
    loaded = {
      dir,
      model: SearchModel.load(dir).catch((error: unknown) => {
        logWarn('Could not load the search model, searching without it', { dir, error: String(error) });
        return null;
      }),
    };
  }
  return loaded.model;
}
