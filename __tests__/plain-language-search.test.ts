/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import CodeGraph from '../src/index';
import { ToolHandler } from '../src/mcp/tools';
import { asksForTests, isPlainLanguage, splitWords } from '../src/search/plain-language';
import { StaticEmbeddings } from '../src/search/static-embeddings';

const made: string[] = [];
function tempDir(files: Record<string, string | Buffer>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-language-'));
  made.push(dir);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  return dir;
}

/** Four pieces, two dimensions: "purge" and "evict" point the same way. */
function tinyModel(): string {
  const vectors = Int8Array.from([0, 0, 100, 0, 100, 5, 0, 100]);
  const header = Buffer.from(JSON.stringify({ embeddings: { dtype: 'I8', shape: [4, 2], data_offsets: [0, 8] } }));
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(header.length));
  return tempDir({
    'model.safetensors': Buffer.concat([size, header, Buffer.from(vectors.buffer)]),
    'tokenizer.json': JSON.stringify({
      model: { type: 'WordPiece', unk_token: '[UNK]', vocab: { '[UNK]': 0, purge: 1, evict: 2, '##s': 3 } },
    }),
  });
}

afterAll(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

describe('query classification', () => {
  it('tells a question from a symbol lookup', () => {
    expect(isPlainLanguage('how are routes registered')).toBe(true);
    expect(isPlainLanguage('how extractors implement FromRequest')).toBe(true);
    expect(isPlainLanguage('registerRoute')).toBe(false);
    expect(isPlainLanguage('registerRoute RouteTable.add')).toBe(false);
  });

  it('does not take "excluding tests" for a question about tests', () => {
    expect(asksForTests('which tests cover retries')).toBe(true);
    expect(asksForTests('who calls it, excluding tests')).toBe(false);
    expect(asksForTests('callers in src/, not the tests')).toBe(false);
  });

  it('splits names into words', () => {
    expect(splitWords('parseHTTPRequest_v2')).toBe('parse HTTP Request v2');
  });
});

describe('plain-language search', () => {
  let cg: CodeGraph;
  let dir: string;
  const files = async (query: string) => (await cg.searchNodes(query, { limit: 10 })).map((r) => r.node.filePath);

  beforeAll(async () => {
    dir = tempDir({
      'src/table.ts': 'export class RouteTable {\n  registerRoute(path: string) { return path; }\n}\n',
      'src/how.ts': 'export function howl() { return 1; }\nexport function area() { return 2; }\n',
      'src/entries.ts': 'export function evict(id: string) { return id; }\n',
      'pkg/a/queue.ts': 'export function enqueueJob(id: string) { return id; }\n',
      'pkg/b/queue.ts': 'export function enqueueJob(id: string) { return id; }\n',
      'tests/table.test.ts': 'export function registerRouteTest() { return 1; }\n',
    });
    cg = CodeGraph.initSync(dir, { config: { include: ['**/*.ts'], exclude: [] } });
    await cg.indexAll();
  });
  afterAll(() => cg?.destroy());
  afterEach(() => { delete process.env.SPANNERCG_PLAIN_LANGUAGE; delete process.env.SPANNERCG_SEARCH_MODEL; });

  it('finds a camelCase name by other forms of its words, and ranks tests lower', async () => {
    const found = await files('how are routes registered');
    expect(found[0]).toBe('src/table.ts');
    expect(found).toContain('tests/table.test.ts');
  });

  it('is off with SPANNERCG_PLAIN_LANGUAGE=0', async () => {
    process.env.SPANNERCG_PLAIN_LANGUAGE = '0';
    expect((await files('how are routes registered'))[0]).not.toBe('src/table.ts');
  });

  it('puts a folder named in the question first', async () => {
    expect((await files('what enqueues a job in pkg/b/queue'))[0]).toBe('pkg/b/queue.ts');
    expect((await files('what enqueues a job in pkg/a/queue'))[0]).toBe('pkg/a/queue.ts');
  });

  it('respects a kind filter', async () => {
    const kinds = (await cg.searchNodes('registered routes', { limit: 10, kinds: ['class'] })).map((r) => r.node.kind);
    expect(new Set(kinds)).toEqual(new Set(['class']));
  });

  it('leads explore with the file that search ranks first', async () => {
    const text = (await new ToolHandler(cg).execute('spannercg_explore', { query: 'how are routes registered' })).content[0]!.text;
    expect(text.match(/^\*\*`([^`]+)`/m)?.[1]).toBe('src/table.ts');
  });

  it('sees code that was added after the first question', async () => {
    fs.writeFileSync(path.join(dir, 'src/ledger.ts'), 'export function reconcileLedger() { return 1; }\n');
    expect(await files('reconciling ledgers')).not.toContain('src/ledger.ts');
    await cg.sync();
    expect((await files('reconciling ledgers'))[0]).toBe('src/ledger.ts');
  });

  it('finds other words for the same thing with a search model', async () => {
    expect(await files('purge it')).not.toContain('src/entries.ts');
    process.env.SPANNERCG_SEARCH_MODEL = tinyModel();
    const other = await CodeGraph.open(dir);
    try {
      expect((await other.searchNodes('purge it', { limit: 10 }))[0]!.node.filePath).toBe('src/entries.ts');
    } finally {
      other.destroy();
    }
  });
});

describe('StaticEmbeddings', () => {
  it('splits words into known pieces and gives similar words similar vectors', () => {
    const model = StaticEmbeddings.load(tinyModel());
    expect(model.tokenize('Purges, unknown')).toEqual([1, 3]);
    const [a, b] = [model.encode('purge'), model.encode('evict')];
    expect(a[0]! * b[0]! + a[1]! * b[1]!).toBeGreaterThan(16000);
  });

  it('refuses a folder that is not such a model', () => {
    expect(() => StaticEmbeddings.load(os.tmpdir())).toThrow();
  });
});
