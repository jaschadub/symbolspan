/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

import { describe, expect, it } from 'vitest';
import { batchWriteInTransactions, WriterFencedError, type WriteFence } from '../src/db/write-fence';
import type { SpannerDatabase, SpannerRwTransaction } from '../src/db/spanner-client';

const FENCE: WriteFence = { sql: 'SELECT value AS holder', params: {}, holder: '7' };

/** Commits a transaction's keys unless `refuse` returns a gRPC code for them. */
function fakeDb(opts: { holder?: () => string | null; refuse?: (keys: string[]) => number | undefined }) {
  const commits: string[][] = [];
  const db: Pick<SpannerDatabase, 'runTransactionAsync'> = {
    async runTransactionAsync(fn) {
      const keys: string[] = [];
      const holder = opts.holder ? opts.holder() : '7';
      return fn({
        run: async () => [holder === null ? [] : [{ holder }]],
        upsert: (_table: string, row: { key: string }) => { keys.push(row.key); },
        end: () => undefined,
        commit: async () => {
          const code = opts.refuse?.(keys);
          if (code !== undefined) throw Object.assign(new Error(`refused ${code}`), { code });
          commits.push(keys);
        },
      } as unknown as SpannerRwTransaction);
    },
  };
  return { db, commits };
}

async function write(db: Pick<SpannerDatabase, 'runTransactionAsync'>, keys: string[], size = 1) {
  const ok: number[] = [];
  const failed: Array<{ indexes: number[]; code: number }> = [];
  let error: unknown = null;
  const stream = batchWriteInTransactions(db, keys.map((key) => ({ key })), {
    fence: FENCE, sizeOf: () => size, apply: (g, txn) => txn.upsert('t', g),
  });
  try {
    for await (const { indexes, status } of stream) {
      if (status.code === 0) ok.push(...indexes);
      else failed.push({ indexes, code: status.code });
    }
  } catch (err) {
    error = err;
  }
  return { ok: ok.sort((a, b) => a - b), failed, error };
}

const keys = (n: number): string[] => Array.from({ length: n }, (_, i) => `k${i}`);

describe('batchWriteInTransactions', () => {
  it('commits every group once while the run holds the fence', async () => {
    const { db, commits } = fakeDb({});
    const res = await write(db, keys(1201));
    expect(res).toMatchObject({ failed: [], error: null });
    expect(res.ok).toHaveLength(1201);
    expect(commits.length).toBeGreaterThan(1);
    expect(commits.flat().sort()).toEqual(keys(1201).sort());
  });

  it('keeps a commit within the byte budget', async () => {
    const { db, commits } = fakeDb({});
    await write(db, keys(10), 3 * 1024 * 1024);
    expect(commits.map((c) => c.length)).toEqual(Array(10).fill(1));
  });

  it.each([['a newer epoch', '8'], ['no epoch at all', null]])('writes nothing under %s', async (_, holder) => {
    const { db, commits } = fakeDb({ holder: () => holder });
    const res = await write(db, keys(3));
    expect(res.error).toBeInstanceOf(WriterFencedError);
    expect(commits).toEqual([]);
  });

  it('reports what landed before the takeover, then the takeover', async () => {
    let reads = 0;
    const { db, commits } = fakeDb({ holder: () => (reads++ < 2 ? '7' : '8') });
    const res = await write(db, keys(5000));
    expect(res.error).toBeInstanceOf(WriterFencedError);
    expect(commits.flat()).toHaveLength(1000);
  });

  it('splits a commit that is too large', async () => {
    const { db, commits } = fakeDb({ refuse: (k) => (k.length > 100 ? 3 : undefined) });
    const res = await write(db, keys(500));
    expect(res).toMatchObject({ failed: [], error: null });
    expect(commits.flat()).toHaveLength(500);
  });

  it('names the one bad group and lands the rest', async () => {
    const { db } = fakeDb({ refuse: (k) => (k.includes('k42') ? 5 : undefined) });
    const res = await write(db, keys(500));
    expect(res.failed).toEqual([{ indexes: [42], code: 5 }]);
    expect(res.ok).toHaveLength(499);
  });

  it('leaves a lost connection to the caller to retry, whole', async () => {
    const { db } = fakeDb({ refuse: () => 14 });
    expect((await write(db, keys(3))).failed).toEqual([{ indexes: [0, 1, 2], code: 14 }]);
  });
});
