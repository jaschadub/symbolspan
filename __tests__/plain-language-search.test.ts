/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import CodeGraph from '../src/index';
import { ToolHandler } from '../src/mcp/tools';
import { NameList, graphVersion, withoutNewVersion } from '../src/db/name-list';
import { createDatabase } from '../src/db/sqlite-adapter';
import { bestChunk, headComments, matchBodies } from '../src/search/body-match';
import { asksForTests, isPlainLanguage } from '../src/search/plain-language';
import { BytePairTokenizer, SearchModel } from '../src/search/search-model';
import { stem } from '../src/search/stem';
import { splitWords } from '../src/search/word-index';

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
    const text = (await new ToolHandler(cg).execute('symbolspan_explore', { query: 'how are routes registered' })).content[0]!.text;
    expect(text.match(/^\*\*`([^`]+)`/m)?.[1]).toBe('src/table.ts');
  });

  it('sees code that was added after the first question', async () => {
    fs.writeFileSync(path.join(dir, 'src/ledger.ts'), 'export function reconcileLedger() { return 1; }\n');
    expect(await files('reconciling ledgers')).not.toContain('src/ledger.ts');
    await cg.sync();
    expect((await files('reconciling ledgers'))[0]).toBe('src/ledger.ts');
  });

  it('keeps its index next to the graph, and does without it when it is damaged', async () => {
    const kept = path.join(dir, '.symbolspan/question-index.db');
    await files('how are routes registered');
    expect(fs.existsSync(kept)).toBe(true);
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-language-'));
    made.push(copy);
    fs.cpSync(dir, copy, { recursive: true });
    fs.writeFileSync(path.join(copy, '.symbolspan/question-index.db'), 'not a database'.repeat(500));
    const other = await CodeGraph.open(copy);
    try {
      expect((await other.searchNodes('how are routes registered', { limit: 5 }))[0]!.node.filePath).toBe('src/table.ts');
    } finally {
      other.destroy();
    }
  });

  it('forgets code that was removed', async () => {
    fs.writeFileSync(path.join(dir, 'src/gone.ts'), 'export function calibrateTelescope() { return 1; }\n');
    await cg.sync();
    expect((await files('calibrating telescopes'))[0]).toBe('src/gone.ts');
    fs.rmSync(path.join(dir, 'src/gone.ts'));
    await cg.sync();
    expect(await files('calibrating telescopes')).not.toContain('src/gone.ts');
  });

  it('searches without the model when its folder does not work', async () => {
    process.env.SPANNERCG_SEARCH_MODEL = os.tmpdir();
    expect((await files('how are routes registered'))[0]).toBe('src/table.ts');
  });
});

describe('reading the text of files', () => {
  // Same names in both files: only the bodies tell them apart.
  const code = {
    'src/a.ts': 'export function handleOrder(id: string) {\n  return id;\n}\n',
    'src/b.ts': 'export function handleOrder(id: string) {\n  // refund the customer, then refund the shipping\n  const refund = id; return refund;\n}\n',
    'src/c.ts': 'export function handleOrder(id: string) {\n  return id + 1;\n}\n',
  };
  const question = 'where does an order handle the refund';
  const open = async (extra: Record<string, string> = {}) => {
    const cg = CodeGraph.initSync(tempDir({ ...code, ...extra }), { config: { include: ['**/*.ts'], exclude: [] } });
    await cg.indexAll();
    return cg;
  };

  it('ranks the file first whose body answers', async () => {
    const cg = await open();
    try {
      expect((await cg.searchNodes(question, { limit: 5 }))[0]!.node.filePath).toBe('src/b.ts');
    } finally {
      cg.destroy();
    }
  });

  it('reads no file in private mode', async () => {
    const cg = await open({ 'symbolspan.json': '{"privateMode": true}' });
    const read = vi.spyOn(fs.promises, 'readFile');
    const stored = vi.spyOn(cg, 'getStoredFileContents');
    try {
      const results = await cg.searchNodes(question, { limit: 5 });
      expect(results.length).toBeGreaterThan(0);
      expect(read.mock.calls.filter(([f]) => String(f).endsWith('.ts'))).toEqual([]);
      expect(stored).not.toHaveBeenCalled();
      fs.rmSync(path.join(cg.getProjectRoot(), 'symbolspan.json'));
      await cg.searchNodes(question, { limit: 5 });
      expect(read.mock.calls.some(([f]) => String(f).endsWith('b.ts'))).toBe(true);
    } finally {
      vi.restoreAllMocks();
      cg.destroy();
    }
  });

  it('leads explore with the definition of a single name', async () => {
    const cg = await open({
      'src/main.ts': 'import { RefundDesk } from "./desk";\nexport class RefundDeskFactory {\n  make() { return new RefundDesk(); }\n  again() { return this.make(); }\n}\n',
      'src/desk.ts': 'export class RefundDesk {\n  open() { return 1; }\n}\n',
    });
    try {
      const text = (await new ToolHandler(cg).execute('symbolspan_explore', { query: 'RefundDesk' })).content[0]!.text;
      expect(text.match(/^\*\*`([^`]+)`/m)?.[1]).toBe('src/desk.ts');
    } finally {
      cg.destroy();
    }
  });
});

describe('matching text', () => {
  it('stems as the full-text index does', () => {
    const words = ['registered', 'routes', 'queries', 'running', 'relational', 'happily', 'agreed', 'sky', 'controlling', 'as'];
    const { db } = createDatabase(':memory:');
    db.exec("CREATE VIRTUAL TABLE t USING fts5(w, tokenize='porter unicode61'); CREATE VIRTUAL TABLE v USING fts5vocab(t, 'row')");
    for (const word of words) {
      db.exec('DELETE FROM t');
      db.prepare('INSERT INTO t VALUES (?)').run(word);
      expect(stem(word)).toBe((db.prepare('SELECT term FROM v').get() as { term: string }).term);
    }
    db.close();
  });

  it('counts the words inside names', () => {
    const match = matchBodies(['a', 'b'], new Map([['a', 'call(parseHTTPRequest)'], ['b', 'nothing here at all']]),
      new Map([['pars', 1], ['http', 1]]));
    expect(match.get('a')!.text).toBe(1);
    expect(match.get('b')!.text).toBe(0);
  });

  it('finds the part of a file that answers', () => {
    const filler = 'const x = 1;\n'.repeat(300);
    expect(bestChunk(`${filler}retry the upload\n${filler}`, new Map([['retri', 1]]))).toContain('retry the upload');
  });

  it('skips the license when it reads the first comments', () => {
    expect(headComments('/* Copyright someone */\n/* Keeps the queue short. */\ncode();')).toBe('Keeps the queue short.');
  });
});

describe('NameList', () => {
  const open = () => {
    const { db } = createDatabase(':memory:');
    db.exec("CREATE TABLE nodes (name TEXT); INSERT INTO nodes VALUES ('openFile'), ('File'), ('profile'), ('x'), ('File')");
    return db;
  };

  it('finds names by a part of them, and by length', () => {
    const db = open();
    const list = new NameList(db);
    expect(list.containing('FILE')).toEqual(['File', 'profile', 'openFile']);
    expect(list.containing('a%b')).toBeNull();
    expect(list.ofLength(4, 7)).toEqual(['File', 'profile']);
    expect(list.ofLength(-1, 1)).toEqual(['x']);
    db.exec("INSERT INTO nodes VALUES ('Files')");
    expect(list.containing('files')).toEqual(['Files']);
    db.close();
  });

  it('does not count derived data as a change of the graph', () => {
    const db = open();
    const before = graphVersion(db);
    withoutNewVersion(db, () => db.exec("INSERT INTO nodes VALUES ('derived')"));
    expect(graphVersion(db)).toBe(before);
    db.exec("INSERT INTO nodes VALUES ('real')");
    expect(graphVersion(db)).not.toBe(before);
    db.close();
  });
});

describe('search model', () => {
  it('merges the pairs that rank first', () => {
    const tokenizer = new BytePairTokenizer({
      model: { vocab: { a: 0, b: 1, c: 2, ab: 3, bc: 4, '\u0120ab': 5, '\u0120': 6 }, merges: ['a b', ['b', 'c'], '\u0120 ab'] },
    });
    expect(tokenizer.encode('abc ab')).toEqual([3, 2, 5]);
  });

  it('refuses a folder that is not such a model', async () => {
    await expect(SearchModel.load(os.tmpdir())).rejects.toThrow();
  });
});
