/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * `symbolspan_uses` against a real database: a library in one repo, used from
 * two others, one of which was pushed without its source.
 * Gate: SPANNERCG_OMNI_ENDPOINT (or the YugabyteDB suite's endpoint).
 */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { SpannerStore } from '../src/db/spanner-store';
import { RepoRouter } from '../src/mcp/repo-router';
import { ToolHandler } from '../src/mcp/tools';
import { RegistryStore } from '../src/registry/registry-store';
import type { Node, UnresolvedReference } from '../src/types';
import { describeOmni, omniGraphConfig, omniRegistryCoords, requireOrSkipOmni } from './helpers/omni-test-env';

const RUN = Date.now().toString(36);
const REGISTRY = `cg-uses-reg-${RUN}`;
const REPOS = {
  'acme/lib': { path: 'lib/auth.ts', source: 'export class TokenWrapper {\n}\n', node: 'TokenWrapper', kind: 'class', stored: true },
  'acme/app': { path: 'src/app.ts', source: "import { TokenWrapper } from 'lib';\nexport function login() {\n  return new TokenWrapper();\n}\n", node: 'login', kind: 'function', stored: true },
  'acme/closed': { path: 'src/closed.ts', source: '', node: 'signIn', kind: 'function', stored: false },
  'acme/unrelated': { path: 'src/x.ts', source: 'export const TokenWrappers = 1;\n', node: 'TokenWrappers', kind: 'constant', stored: true },
} as const;
const graphDb = (i: number): string => `cg-uses-${i}-${RUN}`;

describeOmni('symbolspan_uses over a real database', () => {
  let registry: RegistryStore | undefined;
  let handler: ToolHandler;

  beforeAll(async (ctx) => {
    await requireOrSkipOmni(ctx);
    registry = await RegistryStore.create(omniRegistryCoords(REGISTRY));
    for (const [i, [repoId, r]] of Object.entries(REPOS).entries()) {
      const store = await SpannerStore.create(omniGraphConfig(graphDb(i)));
      const id = `${r.kind}:${r.node}`;
      await store.storeFileBundles([{
        nodes: [{
          id, kind: r.kind, name: r.node, qualifiedName: r.node, filePath: r.path, language: 'typescript',
          startLine: repoId === 'acme/app' ? 2 : 1, endLine: 4, startColumn: 0, endColumn: 0, updatedAt: 1,
        } as Node],
        edges: [],
        refs: r.stored ? [] : [{
          fromNodeId: id, referenceName: 'auth.TokenWrapper', referenceKind: 'calls', line: 9, column: 2, filePath: r.path, language: 'typescript',
        } as UnresolvedReference],
        file: { path: r.path, contentHash: 'h', language: 'typescript', size: 1, modifiedAt: 1, indexedAt: 1, nodeCount: 1 },
      }]);
      if (r.stored) await store.putFileContents([{ path: r.path, content: r.source, contentHash: 'h' }]);
      await store.close();
      await registry.ensureRepo(repoId, { graphDatabase: graphDb(i) });
    }
    handler = new ToolHandler(null);
    handler.setRepoRouter(new RepoRouter(omniRegistryCoords(REGISTRY)));
  }, 240_000);

  afterAll(async () => {
    if (!registry) return;
    for (const i of Object.keys(REPOS).keys()) {
      const store = SpannerStore.open(omniGraphConfig(graphDb(i)));
      await store.dropDatabase().catch(() => undefined);
      await store.close().catch(() => undefined);
    }
    await registry.dropDatabase().catch(() => undefined);
    await registry.close().catch(() => undefined);
  }, 120_000);

  const uses = async (args: Record<string, unknown>): Promise<string> => {
    const r = await handler.execute('symbolspan_uses', args);
    expect(r.isError).not.toBe(true);
    return r.content[0]!.text;
  };

  it('finds the uses in every repo, with and without stored source', async () => {
    const out = await uses({ texts: ['TokenWrapper'] });
    expect(out).toContain('3 files of 3 repos (4 searched)');
    expect(out).toContain('acme/lib (defines it)');
    expect(out).toContain('3 in login: return new TokenWrapper();');
    expect(out).toContain('9: calls auth.TokenWrapper');
    expect(out).toContain('acme/closed (1)');
  }, 60_000);

  it('narrows to one repo, and lists the repos for an unknown name', async () => {
    expect(await uses({ texts: ['TokenWrapper'], repo: 'app' })).toContain('1 file of 1 repo (1 searched)');
    expect(await uses({ texts: ['TokenWrapper', 'login'], repo: 'app' })).toMatch(/"TokenWrapper" is in 1 file[^]*"login" is in 1 file/);
    expect(await uses({ texts: ['TokenWrapper'], repo: 'nonesuch' })).toContain('acme/app');
  }, 60_000);
});
