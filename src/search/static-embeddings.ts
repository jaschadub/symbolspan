/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * A small search model that needs no runtime: a table with one vector per word
 * piece (Model2Vec format). A text's vector is the mean of its pieces' vectors,
 * so encoding is a table lookup on the CPU.
 *
 * Reads a folder with `model.safetensors` and `tokenizer.json`, for example
 * https://huggingface.co/minishlab/blink-code-16M-int8 (MIT, 17 MB).
 */

import * as fs from 'fs';
import * as path from 'path';

const MAX_WORD_LENGTH = 100;

export class StaticEmbeddings {
  private constructor(
    private readonly table: Int8Array,
    readonly dimensions: number,
    private readonly vocab: Map<string, number>,
    private readonly unknownId: number,
  ) {}

  /** Throws when the folder is not a model of this format. */
  static load(dir: string): StaticEmbeddings {
    const file = fs.readFileSync(path.join(dir, 'model.safetensors'));
    const headerSize = Number(file.readBigUInt64LE(0));
    const header = JSON.parse(file.toString('utf-8', 8, 8 + headerSize));
    const tensor = header.embeddings;
    if (tensor?.dtype !== 'I8' || tensor.shape?.length !== 2) {
      throw new Error(`${dir}: expected an int8 "embeddings" table`);
    }
    const tokenizer = JSON.parse(fs.readFileSync(path.join(dir, 'tokenizer.json'), 'utf-8'));
    if (tokenizer.model?.type !== 'WordPiece') throw new Error(`${dir}: expected a WordPiece tokenizer`);
    const start = 8 + headerSize + tensor.data_offsets[0];
    const vocab = new Map<string, number>(Object.entries(tokenizer.model.vocab as Record<string, number>));
    return new StaticEmbeddings(
      new Int8Array(file.buffer, file.byteOffset + start, tensor.shape[0] * tensor.shape[1]),
      tensor.shape[1],
      vocab,
      vocab.get(tokenizer.model.unk_token) ?? -1,
    );
  }

  /** Unit vector scaled to int8. All zeros when no word is known. */
  encode(text: string): Int8Array {
    const sum = new Float64Array(this.dimensions);
    for (const id of this.tokenize(text)) {
      for (let j = 0, at = id * this.dimensions; j < this.dimensions; j++) sum[j]! += this.table[at + j]!;
    }
    let norm = 0;
    for (const v of sum) norm += v * v;
    norm = Math.sqrt(norm);
    const out = new Int8Array(this.dimensions);
    // Components of a unit vector this long stay well below 0.5, so use the range.
    if (norm > 0) for (let j = 0; j < out.length; j++) out[j] = Math.max(-127, Math.min(127, Math.round((sum[j]! / norm) * 254)));
    return out;
  }

  /** Lowercased BERT word pieces, without the unknown ones. */
  tokenize(text: string): number[] {
    const ids: number[] = [];
    const words = text.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '')
      .match(/\p{Script=Han}|[^\s\p{P}\p{S}\p{Cc}\p{Script=Han}]+|[\p{P}\p{S}]/gu) ?? [];
    for (const word of words) {
      if (word.length > MAX_WORD_LENGTH) continue;
      const pieces: number[] = [];
      for (let start = 0; start < word.length; ) {
        let end = word.length;
        let id: number | undefined;
        for (; end > start; end--) {
          id = this.vocab.get((start > 0 ? '##' : '') + word.slice(start, end));
          if (id !== undefined) break;
        }
        if (id === undefined) { pieces.length = 0; break; }
        pieces.push(id);
        start = end;
      }
      for (const id of pieces) if (id !== this.unknownId) ids.push(id);
    }
    return ids;
  }
}

let loaded: { dir: string; model: StaticEmbeddings } | null = null;

/** The model that SPANNERCG_SEARCH_MODEL points to, or null when it is not set. Throws when it is unusable. */
export function loadSearchModel(): StaticEmbeddings | null {
  const dir = process.env.SPANNERCG_SEARCH_MODEL;
  if (!dir) return null;
  if (loaded?.dir !== dir) loaded = { dir, model: StaticEmbeddings.load(dir) };
  return loaded.model;
}
