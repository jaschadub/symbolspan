/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/** The all-repo "find every use" lookup, over fake per-repo stores. */

import { describe, expect, it } from 'vitest';
import type { RepoInfo } from '../src/mcp/repo-router';
import { findUsesAcrossRepos, matcherFor, renderUses, type RecordedUse, type UsesInRepo, type UsesStore } from '../src/mcp/uses-across-repos';
import type { Node } from '../src/types';

interface FakeRepo {
  files?: Record<string, string>;
  nodes?: Partial<Node>[];
  recorded?: RecordedUse[];
  withoutSource?: number;
  hangs?: boolean;
  fails?: string;
  privateMode?: string;
}

const closed: string[] = [];

function run(repos: Record<string, FakeRepo>, text: string, opts: { tests?: boolean; timeoutMs?: number } = {}) {
  const infos = Object.keys(repos).map((repoId): RepoInfo => ({
    repoId, graphDatabase: repoId, headSha: null, languages: null, updatedAt: '',
  }));
  const openStore = async ({ repoId }: RepoInfo): Promise<UsesStore> => {
    const { files = {}, nodes = [], recorded = [], withoutSource = 0, hangs, fails, privateMode } = repos[repoId]!;
    return {
      findFilesContaining: async (t) => {
        if (fails) throw new Error(fails);
        if (hangs) await new Promise(() => undefined);
        return { paths: Object.keys(files).filter((p) => files[p]!.includes(t)), withoutSource };
      },
      getFileContents: async (paths) => new Map(paths.map((p) => [p, files[p]!])),
      getNodesByFilePaths: async (paths) => nodes.filter((n) => paths.includes(n.filePath!)) as Node[],
      findRecordedUses: async () => recorded,
      getMetadata: async () => privateMode ?? null,
      close: async () => { closed.push(repoId); },
    };
  };
  return findUsesAcrossRepos({ repos: infos, openStore, texts: [text], ...opts }).then(([results]) => results!);
}

const render = (text: string, results: UsesInRepo[]): string => renderUses([text], [results]);

describe('matcherFor', () => {
  it('matches whole words, and text ending in punctuation anywhere', () => {
    expect(matcherFor('get')('x.get(1)')).toBe(true);
    expect(matcherFor('get')('get_all(target)')).toBe(false);
    expect(matcherFor('/v3/')("url = '/v3/limits'")).toBe(true);
    expect(matcherFor('a.b')('a_b axb')).toBe(false);
  });
});

describe('findUsesAcrossRepos', () => {
  it('finds uses of a class in repos that only import it, with the enclosing function', async () => {
    const results = await run({
      lib: {
        files: { 'lib.py': 'class Wrapper:\n    pass\n' },
        nodes: [{ kind: 'class', name: 'Wrapper', qualifiedName: 'Wrapper', filePath: 'lib.py', startLine: 1, endLine: 2 }],
      },
      app: {
        files: { 'app.py': 'import lib\ndef auth():\n    return lib.Wrapper()\n' },
        nodes: [
          { kind: 'file', name: 'app.py', qualifiedName: 'app.py', filePath: 'app.py', startLine: 1, endLine: 3 },
          { kind: 'function', name: 'auth', qualifiedName: 'auth', filePath: 'app.py', startLine: 2, endLine: 3 },
        ],
      },
      other: { files: { 'x.py': 'WrapperFactory()\n' } },
    }, 'Wrapper');
    expect(results.map((r) => [r.repoId, r.files.length])).toEqual([['app', 1], ['lib', 1], ['other', 0]]);
    const out = render('Wrapper', results);
    expect(out).toContain('2 files of 2 repos (3 searched)');
    expect(out).toContain('3 in auth: return lib.Wrapper()');
    expect(out).toContain('lib (defines it)');
    expect(out).toContain('no other repo needs checking');
  });

  it('counts test files, and lists them on request', async () => {
    const repos = { app: { files: { 'tests/test_a.py': 'thing()\n' } } };
    const out = render('thing', await run(repos, 'thing'));
    expect(out).toContain('not in the non-test code');
    expect(out).toContain('Only in test or example files: app.');
    expect(render('thing', await run(repos, 'thing', { tests: true }))).toContain('tests/test_a.py');
  });

  it('gives the place but never the line of a config file, which may hold a secret', async () => {
    const out = render('password', await run({
      app: { files: { 'config/app.yml': 'db:\n  password: hunter2\n', 'app.properties': 'db.password=hunter2\n' } },
    }, 'password'));
    expect(out).toContain('config/app.yml\n    2: (config file, line not shown)');
    expect(out).toContain('app.properties');
    expect(out).not.toContain('hunter2');
  });

  it('uses what the graph recorded where the source is not stored, and says so', async () => {
    const out = render('Wrapper', await run({
      app: {
        withoutSource: 3,
        recorded: [
          { filePath: 'a.py', line: 7, name: 'lib.Wrapper', kind: 'calls' },
          { filePath: 'b.py', line: 1, name: 'WrapperFactory', kind: 'calls' },
        ],
      },
    }, 'Wrapper'));
    expect(out).toContain('7: calls lib.Wrapper');
    expect(out).not.toContain('b.py');
    expect(out).toContain('app (3)');
    expect(out).not.toContain('no other repo needs checking');
  });

  it('reports repos that fail or hang, closes them, and still answers for the rest', async () => {
    closed.length = 0;
    const out = render('thing', await run(
      { good: { files: { 'a.py': 'thing()\n' } }, broken: { fails: 'no such database\nstack' }, stuck: { hangs: true } },
      'thing',
      { timeoutMs: 50 },
    ));
    expect(out).toContain('1 file of 1 repo (1 searched)');
    expect(out).toContain('broken (no such database)');
    expect(out).toContain('stuck (no answer within');
    expect(out).not.toContain('no other repo needs checking');
    expect(closed.sort()).toEqual(['broken', 'good', 'stuck']);
  });

  it('names the file but not the line in a private repo', async () => {
    const out = render('thing', await run({ app: { files: { 'a.py': 'thing("s3cret")\n' }, privateMode: 'on' } }, 'thing'));
    expect(out).toContain('a.py');
    expect(out).toContain('line not shown');
    expect(out).not.toContain('s3cret');
  });

  it('cuts the repo with many matches, not the ones with few', async () => {
    const files = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`src/f${i}.py`, 'thing() # padding padding\n'.repeat(12)]));
    const out = render('thing', await run({ big: { files }, small: { files: { 'only.py': 'thing()\n' } } }, 'thing'));
    expect(out.length).toBeLessThan(5_000);
    expect(out).toContain('big: 150 files');
    expect(out).toMatch(/more files not shown/);
    expect(out).toContain('only.py\n    1: thing()');
    expect(out).toContain('Some lists are cut');
  });

  it('lists several texts separately, and keeps what was found before a repo failed', async () => {
    let calls = 0;
    const store: UsesStore = {
      findFilesContaining: async () => {
        if (++calls > 1) throw new Error('gone');
        return { paths: ['a.py'], withoutSource: 0 };
      },
      getFileContents: async () => new Map([['a.py', 'one()\n']]),
      getNodesByFilePaths: async () => [],
      findRecordedUses: async () => [],
      getMetadata: async () => null,
      close: async () => undefined,
    };
    const repos: RepoInfo[] = [{ repoId: 'app', graphDatabase: 'g', headSha: null, languages: null, updatedAt: '' }];
    const texts = ['one', 'two'];
    const [one, two] = renderUses(texts, await findUsesAcrossRepos({ repos, openStore: async () => store, texts })).split('---');
    expect(one).toContain('"one" is in 1 file of 1 repo');
    expect(one).not.toContain('NOT searched');
    expect(two).toContain('app (gone)');
  });

  it('says when it did not read every matching file', async () => {
    const files = Object.fromEntries(Array.from({ length: 230 }, (_, i) => [`f${i}.py`, 'thing()\n']));
    const out = render('thing', await run({ big: { files } }, 'thing'));
    expect(out).toContain('30 more matching files not read');
    expect(out).not.toContain('no other repo needs checking');
  });
});
