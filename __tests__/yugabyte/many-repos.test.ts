/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Many repos on one cluster. Each is a database with its own connections, and
 * a node takes 300, so reading every repo at once fails at 38 repos on one
 * node. Raise the count with SPANNERCG_YUGABYTE_MANY_REPOS.
 */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { SpannerStore } from '../../src/db/spanner-store';
import { collectPortalData, type GraphSampleCache } from '../../src/portal/collect';
import { RegistryStore } from '../../src/registry/registry-store';
import type { Node } from '../../src/types';
import { describeOmni as describeYugabyte, omniGraphConfig, omniRegistryCoords } from '../helpers/yugabyte-test-env';

const REPOS = Number(process.env.SPANNERCG_YUGABYTE_MANY_REPOS ?? 45);
const suffix = `${process.pid % 10000}-${Date.now() % 10000}`;
const REGISTRY = `cg-it-ybmany-${suffix}`;
const graphDb = (i: number): string => `cg-it-ybmany-${suffix}-${i}`;
const HOOK_TIMEOUT = 120_000 + REPOS * 5_000;

async function forEachRepo(work: (i: number) => Promise<unknown>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < REPOS) await work(next++);
  }));
}

describeYugabyte(`${REPOS} repos on one cluster`, () => {
  let registry: RegistryStore;

  beforeAll(async () => {
    registry = await RegistryStore.create(omniRegistryCoords(REGISTRY));
    await forEachRepo(async (i) => {
      const store = await SpannerStore.create(omniGraphConfig(graphDb(i)));
      const nodes = Array.from({ length: i + 1 }, (_, n) => ({
        id: `n${n}`, kind: 'function', name: `fn${n}`, qualifiedName: `fn${n}`, filePath: 'f.ts', language: 'typescript',
        startLine: n, endLine: n, startColumn: 0, endColumn: 0, updatedAt: 1,
      }) as Node);
      await store.storeFileBundles([{
        nodes, edges: [], refs: [],
        file: { path: 'f.ts', contentHash: 'h', language: 'typescript', size: 1, modifiedAt: 1, indexedAt: 1, nodeCount: nodes.length },
      }]);
      await store.close();
      await registry.ensureRepo(`r${i}`, { graphDatabase: graphDb(i) });
    });
  }, HOOK_TIMEOUT);

  afterAll(async () => {
    await forEachRepo(async (i) => {
      const store = SpannerStore.open(omniGraphConfig(graphDb(i)));
      await store.dropDatabase().catch(() => undefined);
    });
    await registry?.dropDatabase().catch(() => undefined);
  }, HOOK_TIMEOUT);

  it('status reads every one of them, then only those that changed', async () => {
    const samples: GraphSampleCache = new Map();
    const collect = () =>
      collectPortalData({ registry: omniRegistryCoords(REGISTRY), project: null, nowMs: Date.now(), samples });
    const nodesByRepo = (data: Awaited<ReturnType<typeof collect>>): Record<string, number> =>
      Object.fromEntries(data.repos.map((r) => [r.identity.repoId, r.scale.nodes]));

    const expected = Object.fromEntries(Array.from({ length: REPOS }, (_, i) => [`r${i}`, i + 1]));
    expect(nodesByRepo(await collect())).toEqual(expected);

    const before = new Map(samples);
    await registry.ensureRepo('r0', { graphDatabase: graphDb(0) }); // touches updated_at, as a push does
    expect(nodesByRepo(await collect())).toEqual(expected);
    const reread = [...samples].filter(([db, entry]) => before.get(db) !== entry).map(([db]) => db);
    expect(reread).toEqual([graphDb(0)]);
  }, HOOK_TIMEOUT);
});
