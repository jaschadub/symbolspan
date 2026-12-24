/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * YugabyteDB counterpart of omni-test-env.ts, with the same exports, so
 * vitest.yugabyte.config.ts can run the upstream `*-omni.test.ts` suites
 * against YugabyteDB without editing them. Set SPANNERCG_YUGABYTE_ENDPOINT.
 */

import { describe } from 'vitest';
import {
  fromConnectionProfile,
  toConnectionProfile,
  type SpannerConnectionProfile,
} from '../../src/db/connection-profile';
import { createSpannerClient } from '../../src/db/spanner-client';
import type { RegistryBackendConfig, SpannerBackendConfig } from '../../src/db/spanner-config';
import type { RegistryConfig } from '../../src/registry/registry-store';

type YugabyteProfile = Extract<SpannerConnectionProfile, { backend: 'yugabyte' }>;

export const omniProfile = (endpoint = process.env.SPANNERCG_YUGABYTE_ENDPOINT?.trim()): YugabyteProfile =>
  toConnectionProfile({ backend: 'yugabyte', endpoint }) as YugabyteProfile;

export const OMNI_ENABLED = Boolean(process.env.SPANNERCG_YUGABYTE_ENDPOINT?.trim());
export const OMNI_ENDPOINT = omniProfile().endpoint;
export const describeOmni = describe.runIf(OMNI_ENABLED);

export const omniGraphConfig = (database: string, endpoint?: string): SpannerBackendConfig => ({
  ...fromConnectionProfile(omniProfile(endpoint)),
  database,
});
export const omniRegistryCoords = (database?: string, endpoint?: string): RegistryConfig =>
  fromConnectionProfile(omniProfile(endpoint), database);
export const omniRegistryConfig = (database: string, repoId: string, endpoint?: string): RegistryBackendConfig => ({
  ...omniRegistryCoords(database, endpoint),
  repoId,
});

export async function requireOmni(): Promise<string> {
  const profile = omniProfile();
  await createSpannerClient(profile).instance('default').database('yugabyte').exists!();
  return profile.endpoint;
}
export const requireOrSkipOmni = requireOmni;
