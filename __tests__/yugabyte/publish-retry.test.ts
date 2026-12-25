/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/** A retry after a failed publish must restore what the failed run had removed. */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { expect, it, vi } from 'vitest';
import { CodeGraph } from '../../src/index';
import { RegistryStore } from '../../src/registry/registry-store';
import { SpannerStore } from '../../src/db/spanner-store';
import { BACKEND, OMNI_ENDPOINT, describeOmni, omniGraphConfig, omniRegistryCoords } from '../helpers/yugabyte-test-env';

describeOmni('retry after a failed publish', () => {
  it('keeps the calls from unchanged files', async () => {
    const id = `${process.pid}-${Date.now() % 10000}`;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-retry-'));
    vi.stubEnv('SPANNERCG_SPANNER_BACKEND', BACKEND);
    vi.stubEnv('SPANNERCG_SPANNER_ENDPOINT', OMNI_ENDPOINT);
    vi.stubEnv('SPANNERCG_SPANNER_DATABASE', `cg-it-retry-g-${id}`);
    vi.stubEnv('SPANNERCG_REGISTRY_DATABASE', `cg-it-retry-r-${id}`);
    vi.stubEnv('SPANNERCG_REGISTRY_REPO_ID', 'org/retry');
    const graph = await SpannerStore.create(omniGraphConfig(`cg-it-retry-g-${id}`));
    const registry = await RegistryStore.create(omniRegistryCoords(`cg-it-retry-r-${id}`));
    try {
      fs.writeFileSync(path.join(dir, 'a.ts'), 'export function target(): number {\n  return 1;\n}\n');
      fs.writeFileSync(path.join(dir, 'b.ts'), "import { target } from './a';\nexport function caller(): number {\n  return target();\n}\n");
      const cg = await CodeGraph.init(dir, { index: false });
      await cg.indexAll();
      await cg.pushToSpanner();

      fs.appendFileSync(path.join(dir, 'a.ts'), '// edited\n');
      await cg.sync();
      vi.spyOn(SpannerStore.prototype, 'insertEdges').mockRejectedValueOnce(new Error('connection lost'));
      await expect(cg.pushToSpanner()).rejects.toThrow('connection lost');
      await cg.pushToSpanner(); // the retry succeeds

      const target = (await graph.getNodesByName('target')).find((n) => n.kind === 'function')!;
      const calls = (await graph.getEdgesForNodes([target.id], 'incoming')).filter((e) => e.kind === 'calls');
      expect(calls).toHaveLength(1);
      cg.destroy();
    } finally {
      vi.unstubAllEnvs();
      await graph.dropDatabase().catch(() => undefined);
      await registry.dropDatabase().catch(() => undefined);
      await Promise.all([graph.close(), registry.close()]);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
