/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Kills one node of a 3-node cluster under load. Opt in with the name of its
 * Docker container (see scripts/ci/yugabyte-start.sh), which is started again:
 *
 *   SPANNERCG_YUGABYTE_ENDPOINT=localhost:5433,localhost:5434,localhost:5435 \
 *   SPANNERCG_YUGABYTE_STOPPABLE_NODE=spannercg-yb3 \
 *     npx vitest run -c vitest.yugabyte.config.ts __tests__/yugabyte/failover.test.ts
 */

import { execFileSync } from 'child_process';
import { expect, it } from 'vitest';
import type { SpannerDatabase } from '../../src/db/spanner-client';
import { SpannerStore } from '../../src/db/spanner-store';
import type { Node } from '../../src/types';
import { describeOmni as describeYugabyte, omniGraphConfig } from '../helpers/yugabyte-test-env';

const NODE = process.env.SPANNERCG_YUGABYTE_STOPPABLE_NODE!;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describeYugabyte('YugabyteDB node failure', () => {
  it('reads, transactions and uploads carry on, and nothing is lost or applied twice', async () => {
    const store = await SpannerStore.create(omniGraphConfig(`cg-it-ybfail-${process.pid % 10000}-${Date.now() % 10000}`));
    const { db } = store as unknown as { db: SpannerDatabase };
    let stopped = false;
    try {
      await store.setMetadata('counter', '0');
      const failures: string[] = [];
      let stop = false;
      const repeat = async (work: () => Promise<unknown>): Promise<number> => {
        let n = 0;
        while (!stop) {
          await work().then(() => n++, (e: Error) => failures.push(e.message));
        }
        return n;
      };
      let files = 0;
      const upload = async (): Promise<void> => {
        const file = `f${files++}.ts`;
        const nodes = Array.from({ length: 300 }, (_, i) => ({
          id: `${file}#${i}`, kind: 'function', name: `fn${i}`, qualifiedName: `${file}::fn${i}`, filePath: file, language: 'typescript',
          startLine: i, endLine: i, startColumn: 0, endColumn: 0, updatedAt: 1,
        }) as Node);
        await store.storeFileBundles([{
          nodes, edges: [], refs: [],
          file: { path: file, contentHash: 'h', language: 'typescript', size: 1, modifiedAt: 1, indexedAt: 1, nodeCount: 300 },
        }]);
      };
      const increment = (): Promise<unknown> => db.runTransactionAsync(async (txn) => {
        const [rows] = await txn.run({ sql: "SELECT value FROM project_metadata WHERE key = 'counter'" });
        txn.update('project_metadata', { key: 'counter', value: String(Number(rows[0]!.value) + 1) });
        await txn.commit();
      });
      const running = Promise.all([
        repeat(increment), repeat(upload), repeat(upload), repeat(() => store.getAllFiles()), repeat(() => store.getMetadata('counter')),
      ]);
      await sleep(5_000);
      execFileSync('docker', ['kill', NODE], { stdio: 'pipe' });
      stopped = true;
      await sleep(30_000);
      stop = true;
      const [increments] = await running;

      // A connection cut exactly while COMMIT is in flight has an unknown outcome,
      // which has to surface. Anything else must be invisible.
      expect(failures.length, failures.join('\n')).toBeLessThanOrEqual(1);
      const counter = Number(await store.getMetadata('counter'));
      expect(counter).toBeGreaterThanOrEqual(increments);
      expect(counter).toBeLessThanOrEqual(increments + failures.length);
      const [rows] = await db.run({ sql: 'SELECT COUNT(*) AS n FROM nodes' });
      expect(rows[0]!.n).toBe(files * 300);
    } finally {
      if (stopped) execFileSync('docker', ['start', NODE], { stdio: 'pipe' });
      await store.dropDatabase();
      await store.close();
    }
  });
});
