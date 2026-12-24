/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/** Needs a live YugabyteDB, so it is not part of `npm test`. See VERIFY.md. */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['verify/publish-protocol/*.test.ts'],
    testTimeout: 180_000,
    hookTimeout: 180_000,
    setupFiles: ['./__tests__/helpers/vitest-setup-hermetic-xdg.ts'],
  },
});
