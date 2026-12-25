/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Writes that only land while this run still owns the repo.
 *
 * Checking the writer epoch and writing in separate requests leaves a gap: a
 * process that stalls in between (a laptop that sleeps) writes over whatever a
 * newer run published in the meantime. So a claimed push reads the epoch in
 * the same transaction as every write. The read locks the epoch's row, and a
 * takeover changes that row, so each write lands before the takeover or fails.
 */

import { Readable } from 'stream';
import { chunkByBudget, extractNumericGrpcCode, isRetryableSpannerError } from './batch-budget';
import type { MutationSink, SpannerDatabase } from './spanner-client';

export interface WriteFence {
  /** Selects one row, whose column `holder` names the current owner. */
  sql: string;
  params: Record<string, unknown>;
  /** The value of `holder` for which this run may write. */
  holder: string;
}

export class WriterFencedError extends Error {
  constructor() {
    super('Stopped: a newer indexing run has taken over this repo — its results win, and this run backed off safely.');
    this.name = 'WriterFencedError';
  }
}

export const holdsFence = (fence: WriteFence, rows: ReadonlyArray<Record<string, unknown>>): boolean =>
  rows.length > 0 && String(rows[0]!.holder) === fence.holder;

/** Spanner allows 80,000 changed cells per commit, index entries included. A
 *  commit that is still too large is split below. */
const GROUPS_PER_COMMIT = 500;
const BYTES_PER_COMMIT = 4 * 1024 * 1024;

/**
 * `batchWriteAtLeastOnce` for a fenced push on Spanner, with the same response
 * stream. BatchWrite cannot read, so the groups go through read-write
 * transactions, several groups to each and several transactions at a time.
 */
export function batchWriteInTransactions<G extends object>(
  db: Pick<SpannerDatabase, 'runTransactionAsync'>,
  groups: G[],
  opts: {
    fence: WriteFence;
    /** Buffer a group's mutations on the transaction. */
    apply: (group: G, txn: MutationSink) => void;
    sizeOf: (group: G) => number;
  }
): Readable {
  const { fence, apply, sizeOf } = opts;
  const out = new Readable({ objectMode: true, read: () => undefined });
  let failure: unknown = null;

  const write = async (indexes: number[]): Promise<void> => {
    if (failure !== null) return;
    let written: boolean;
    try {
      written = await db.runTransactionAsync(async (txn) => {
        const [rows] = await txn.run({ sql: fence.sql, params: fence.params, json: true });
        if (!holdsFence(fence, rows)) {
          txn.end();
          return false;
        }
        for (const i of indexes) apply(groups[i]!, txn);
        await txn.commit();
        return true;
      });
    } catch (err) {
      const code = extractNumericGrpcCode(err);
      if (code === undefined) throw err;
      if (indexes.length > 1 && !isRetryableSpannerError(err)) {
        // Too large, or one bad row: the rest must land, and the caller must
        // learn which group failed.
        const mid = indexes.length >> 1;
        await write(indexes.slice(0, mid));
        await write(indexes.slice(mid));
        return;
      }
      out.push({ indexes, status: { code, message: err instanceof Error ? err.message : String(err) } });
      return;
    }
    if (!written) throw new WriterFencedError();
    out.push({ indexes, status: { code: 0 } });
  };

  const commits = chunkByBudget(groups.map((_, i) => i), (i) => sizeOf(groups[i]!), GROUPS_PER_COMMIT, BYTES_PER_COMMIT);
  const concurrency = Math.max(1, Math.trunc(Number(process.env.SPANNERCG_FENCED_WRITE_CONCURRENCY ?? 8)) || 8);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (failure === null && next < commits.length) {
      try {
        await write(commits[next++]!);
      } catch (err) {
        failure ??= err;
      }
    }
  };
  // Every transaction has ended before the stream does: a retry never races one.
  void Promise.all(Array.from({ length: Math.min(concurrency, commits.length) }, worker)).then(() => {
    if (failure === null) out.push(null);
    else out.destroy(failure instanceof Error ? failure : new Error(String(failure)));
  });
  return out;
}
