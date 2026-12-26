/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * When a sync without local state may work from a part of the shared graph.
 *
 * Such a sync copies only the rows it needs (spanner-hydrate.ts), and it does so
 * before it claims the repo. That is safe while the graph stays as it was read.
 * It is not safe when an earlier run stopped halfway, because the next run has to
 * upload that run's files again and this one does not hold them, nor when
 * another run publishes between the copy and the claim. In both cases the sync
 * has to index the whole checkout instead.
 */

import { resolveRegistryTarget } from './attach-resolver';

/** The graph changed after this run copied part of it. Nothing was uploaded. */
export class GraphMovedError extends Error {
  constructor() {
    super('Another indexing run changed the remote codebase knowledge while this one was preparing its update.');
    this.name = 'GraphMovedError';
  }
}

/**
 * Read this BEFORE hydrating, and hand it to pushToSpanner as `hydratedAt`.
 * null: the graph is not at rest, so do not hydrate. undefined: this push has no
 * registry, so no run is ever claimed and there is nothing to compare.
 */
export async function readRestingEpoch(projectRoot: string): Promise<number | null | undefined> {
  const cfg = resolveRegistryTarget(projectRoot);
  if (!cfg) return undefined;
  const { RegistryStore } = await import('../registry/registry-store');
  const { JobLedger } = await import('../registry/job-ledger');
  const registry = RegistryStore.open(cfg);
  try {
    return await new JobLedger(registry).restingEpoch(cfg.repoId);
  } catch (err) {
    if ((err as { code?: number }).code === 5) return null; // no registry database yet
    throw err;
  } finally {
    await registry.close().catch(() => undefined);
  }
}
