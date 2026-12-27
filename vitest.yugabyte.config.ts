/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Integration tests against a live YugabyteDB or PostgreSQL:
 *
 *   npm run build
 *   SYMBOLSPAN_YUGABYTE_ENDPOINT=localhost:5433 npx vitest run -c vitest.yugabyte.config.ts
 *   SYMBOLSPAN_POSTGRES_ENDPOINT=localhost:5432 npx vitest run -c vitest.yugabyte.config.ts
 *
 * Runs __tests__/yugabyte/ plus the upstream Spanner Omni suites, retargeted
 * as they load: they get the test environment in __tests__/helpers/yugabyte-test-env.ts,
 * and the quoted backend name 'omni' becomes 'yugabyte' or 'postgres'. The files themselves stay identical
 * to upstream, so new upstream coverage applies here on the next merge.
 */

import { configDefaults, defineConfig } from 'vitest/config';
import './src/env-names';

const backend = process.env.SPANNERCG_POSTGRES_ENDPOINT?.trim() ? 'postgres' : 'yugabyte';

export default defineConfig({
  plugins: [
    {
      name: 'retarget-omni-suites',
      enforce: 'pre',
      transform(code, id) {
        if (!/-omni\.test\.ts$/.test(id)) return null;
        return code
          .replaceAll('./helpers/omni-test-env', './helpers/yugabyte-test-env')
          .replaceAll("'omni'", `'${backend}'`)
          // The scheme alone does not say which backend a postgresql:// URL is for.
          .replaceAll("'default', OMNI_ENDPOINT)", `'default', OMNI_ENDPOINT, '${backend}')`)
          // Taken apart and rebuilt as host:port, which a postgresql:// URL is not.
          .replaceAll('`${host}:${port ?? 15000}`', 'OMNI_ENDPOINT');
      },
    },
  ],
  test: {
    globals: true,
    environment: 'node',
    include: ['__tests__/*-omni.test.ts', '__tests__/yugabyte/*.test.ts'],
    exclude: [
      ...configDefaults.exclude,
      // Asserts the Omni setup flow itself; yugabyte/journey.test.ts is the counterpart.
      '__tests__/full-journey-omni.test.ts',
      // Stops a node, so it must not run beside the others.
      ...(process.env.SPANNERCG_YUGABYTE_STOPPABLE_NODE ? [] : ['__tests__/yugabyte/failover.test.ts']),
      // Long soak; opt in with SYMBOLSPAN_CHAOS_RUNS.
      ...(process.env.SPANNERCG_CHAOS_RUNS ? [] : ['__tests__/registry-chaos-omni.test.ts']),
    ],
    testTimeout: 180_000,
    hookTimeout: 180_000,
    maxWorkers: 2,
    minWorkers: 1,
    globalSetup: ['./__tests__/helpers/vitest-global-setup.ts'],
    setupFiles: ['./__tests__/helpers/vitest-setup-hermetic-xdg.ts'],
  },
});
