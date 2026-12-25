/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/** Takes the repo over while an older run is in the middle of its writes. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SpannerStore } from '../src/db/spanner-store';
import { WriterFencedError } from '../src/db/write-fence';
import { RegistryStore } from '../src/registry/registry-store';
import type { FileRecord, Node } from '../src/types';
import { describeOmni, omniGraphConfig, omniRegistryCoords } from './helpers/omni-test-env';

const ID = `${process.pid}-${Date.now() % 100000}`;
const KEY = 'writer_epoch:org/fence';

const bundle = (n: number) => {
  const path = `f${n}.ts`;
  const nodes = Array.from({ length: 20 }, (_, i) => ({
    id: `function:${n}-${i}`, kind: 'function', name: `fn${n}x${i}`, qualifiedName: `fn${n}x${i}`, filePath: path,
    language: 'typescript', startLine: i, endLine: i, startColumn: 0, endColumn: 1, updatedAt: 0,
  })) as Node[];
  const file = { path, contentHash: 'h', language: 'typescript', size: 1, modifiedAt: 0, indexedAt: 0, nodeCount: 20 } as FileRecord;
  return { nodes, edges: [], refs: [], file };
};

describeOmni('writes of a run that is taken over', () => {
  let old: SpannerStore;
  let newer: SpannerStore;
  let registry: RegistryStore;

  beforeAll(async () => {
    [old, registry] = await Promise.all([
      SpannerStore.create(omniGraphConfig(`cg-it-fence-g-${ID}`)),
      RegistryStore.create(omniRegistryCoords(`cg-it-fence-r-${ID}`)),
    ]);
    newer = SpannerStore.open(omniGraphConfig(`cg-it-fence-g-${ID}`));
  }, 180_000);
  afterAll(async () => {
    await Promise.all([newer?.dropDatabase().catch(() => undefined), registry?.dropDatabase().catch(() => undefined)]);
    await Promise.all([old?.close(), newer?.close(), registry?.close()]);
  });

  it('end the moment the takeover commits', async () => {
    const takeOver = (epoch: number) => newer.casMetadata(KEY, String(epoch), (cur) => cur === null || Number(cur) < epoch);
    const contents = async () => ({ ...(await newer.dumpGraphForVerification()), files: (await newer.getAllFilePaths()).sort() });
    for (let epoch = 1; epoch <= 6; epoch += 2) {
      expect(await takeOver(epoch)).toBe(true);
      const lift = old.fenceWrites(KEY, String(epoch));
      let error: unknown = null;
      let slabs = 0;
      const writing = (async () => {
        for (;; slabs++) {
          await old.storeFileBundles(Array.from({ length: 40 }, (_, i) => bundle(epoch * 100_000 + slabs * 40 + i)));
          await old.deleteFiles([`f${epoch * 100_000 + slabs * 40}.ts`]);
        }
      })().catch((err) => { error = err; });
      while (slabs < 2 && !error) await new Promise((r) => setTimeout(r, 20));
      expect(await takeOver(epoch + 1)).toBe(true);
      const atTakeover = await contents(); // while the old run still tries
      await writing;
      expect(error).toBeInstanceOf(WriterFencedError);
      expect(await contents()).toEqual(atTakeover);
      await expect(old.setMetadata('indexed_commit_sha', 'old')).rejects.toBeInstanceOf(WriterFencedError);
      await expect(old.putFileContents([{ path: atTakeover.files[0]!, content: 'x', contentHash: 'h' }])).rejects.toBeInstanceOf(WriterFencedError);
      lift();
      await old.setMetadata('unclaimed', String(epoch)); // a store without a claim is not fenced
      expect(await newer.getMetadata('unclaimed')).toBe(String(epoch));
      expect(await newer.getMetadata('indexed_commit_sha')).toBeNull();
    }
  }, 180_000);

  it('never reach the symbol tables', async () => {
    const repo = 'org/fence';
    const files = (fingerprint: string) => [{ path: 'a.ts', fingerprint, defs: [], refs: [] }];
    const none = await registry.getExistingSymbolKeys(repo, []);
    await registry.ensureRepo(repo, { graphDatabase: 'g' }); // epoch 0
    await registry.pushFileBundles(repo, files('now'), [], none, undefined, 0);
    await expect(registry.pushFileBundles(repo, files('old'), [], none, undefined, 1)).rejects.toBeInstanceOf(WriterFencedError);
    expect(await registry.getRegistryFiles(repo)).toEqual(new Map([['a.ts', 'now']]));
  });
});
