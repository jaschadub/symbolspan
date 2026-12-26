/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * `sync --no-local-state` holds only part of the graph. After a run that stopped
 * halfway, or when another run publishes in between, it must index the whole
 * repo: uploading what it holds would remove symbols and links.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CodeGraph } from '../../src/index';
import { RegistryStore } from '../../src/registry/registry-store';
import { SpannerStore } from '../../src/db/spanner-store';
import { GraphMovedError, readRestingEpoch } from '../../src/db/resting-graph';
import { BACKEND, OMNI_ENDPOINT, describeOmni, omniGraphConfig, omniRegistryCoords } from '../helpers/yugabyte-test-env';

const CLI = path.resolve(__dirname, '../../dist/bin/codegraph.js');
const target = (n: number): string => `export function target(): number {\n  return ${n};\n}\n`;

describeOmni('sync without local state after an unfinished run', () => {
  let dir: string;
  let graph: SpannerStore;
  let graphConfig: ReturnType<typeof omniGraphConfig>;
  let registry: RegistryStore;

  /** Exit code and output of the real command. */
  const cli = (args: string[], env: Record<string, string> = {}): { code: number; out: string } => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [CLI, ...args, dir], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe' }) };
    } catch (e) {
      const { status, stdout, stderr } = e as { status: number; stdout: string; stderr: string };
      return { code: status, out: stdout + stderr };
    }
  };
  const expectWhole = async (): Promise<void> => {
    const reader = SpannerStore.open(graphConfig); // a store caches what it read
    try {
      const found = (await reader.getNodesByName('target')).find((n) => n.kind === 'function');
      expect(found, 'the edited file kept its symbols').toBeDefined();
      const calls = (await reader.getEdgesForNodes([found!.id], 'incoming')).filter((e) => e.kind === 'calls');
      expect(calls, 'the unchanged caller kept its link').toHaveLength(1);
    } finally {
      await reader.close();
    }
  };

  beforeEach(async () => {
    const id = `${process.pid}-${Date.now() % 100000}`;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-ci-retry-'));
    vi.stubEnv('SPANNERCG_SPANNER_BACKEND', BACKEND);
    vi.stubEnv('SPANNERCG_SPANNER_ENDPOINT', OMNI_ENDPOINT);
    vi.stubEnv('SPANNERCG_SPANNER_DATABASE', `cg-it-ci-g-${id}`);
    vi.stubEnv('SPANNERCG_REGISTRY_DATABASE', `cg-it-ci-r-${id}`);
    vi.stubEnv('SPANNERCG_REGISTRY_REPO_ID', 'org/ci-retry');
    vi.stubEnv('SPANNERCG_TELEMETRY', '0');
    graphConfig = omniGraphConfig(`cg-it-ci-g-${id}`);
    [graph, registry] = await Promise.all([
      SpannerStore.create(graphConfig),
      RegistryStore.create(omniRegistryCoords(`cg-it-ci-r-${id}`)),
    ]);
    fs.writeFileSync(path.join(dir, 'a.ts'), target(1));
    fs.writeFileSync(path.join(dir, 'b.ts'), "import { target } from './a';\nexport function caller(): number {\n  return target();\n}\n");
    expect(cli(['index', '--no-local-state', '--quiet']).code).toBe(0);
    await expectWhole();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all([graph.dropDatabase().catch(() => undefined), registry.dropDatabase().catch(() => undefined)]);
    await Promise.all([graph.close(), registry.close()]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // The job counts as dead when its heartbeat is a day old.
  const crashedSync = async (point: string): Promise<void> => {
    fs.writeFileSync(path.join(dir, 'a.ts'), target(2));
    expect(cli(['sync', '--no-local-state'], { SPANNERCG_TEST_CRASH_AT: point }).code).toBe(43);
    await registry.runTransaction(async (txn) => {
      const [rows] = await txn.run({ sql: "SELECT repo_id, job_id FROM index_jobs WHERE state NOT IN ('DONE', 'FAILED')", json: true });
      for (const row of rows as Array<Record<string, string>>) {
        txn.update('index_jobs', { ...row, heartbeat_at: new Date(Date.now() - 86_400_000).toISOString() });
      }
      await txn.commit();
    });
  };

  it.each(['after-plan', 'between-pushes'])('a retry after a crash (%s) loses nothing', async (point) => {
    await crashedSync(point);
    expect(await readRestingEpoch(dir)).toBeNull();
    const retry = cli(['sync', '--no-local-state']);
    expect(retry.code, retry.out).toBe(0);
    expect(retry.out).toMatch(/Indexing the whole repo/);
    await expectWhole();

    // The graph is whole again, so the next sync works from its changes only.
    fs.writeFileSync(path.join(dir, 'a.ts'), target(3));
    const next = cli(['sync', '--no-local-state']);
    expect(next.code, next.out).toBe(0);
    expect(next.out).toMatch(/1 changed/);
    await expectWhole();
  });

  it('refuses a push that was prepared from an older graph, and uploads nothing', async () => {
    const hydratedAt = (await readRestingEpoch(dir))!;
    expect(hydratedAt).toBeGreaterThan(0);
    fs.writeFileSync(path.join(dir, 'a.ts'), target(2));
    expect(cli(['sync', '--no-local-state']).code).toBe(0); // another run

    const cg = await CodeGraph.init(dir, { index: false }); // holds no files at all
    try {
      await expect(cg.pushToSpanner({ hydratedAt })).rejects.toThrow(GraphMovedError);
    } finally {
      cg.destroy();
    }
    await expectWhole();
    expect(await readRestingEpoch(dir)).toBe(hydratedAt + 1);
  });
});
