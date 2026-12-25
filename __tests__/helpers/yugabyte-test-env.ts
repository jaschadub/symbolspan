/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * YugabyteDB and PostgreSQL counterpart of omni-test-env.ts, with the same
 * exports, so vitest.yugabyte.config.ts can run the upstream `*-omni.test.ts`
 * suites against them without editing them. Set SPANNERCG_YUGABYTE_ENDPOINT or
 * SPANNERCG_POSTGRES_ENDPOINT, not both.
 */

import { describe } from 'vitest';
import {
  fromConnectionProfile,
  toConnectionProfile,
  type SpannerConnectionProfile,
} from '../../src/db/connection-profile';
import { createSpannerClient } from '../../src/db/spanner-client';
import type { RegistryBackendConfig, SpannerBackendConfig } from '../../src/db/spanner-config';
import { ysqlFlavor } from '../../src/db/yugabyte/flavor';
import type { RegistryConfig } from '../../src/registry/registry-store';

const POSTGRES_ENDPOINT = process.env.SPANNERCG_POSTGRES_ENDPOINT?.trim();
const LIVE_ENDPOINT = POSTGRES_ENDPOINT || process.env.SPANNERCG_YUGABYTE_ENDPOINT?.trim();

export const BACKEND = POSTGRES_ENDPOINT ? 'postgres' : 'yugabyte';
export const FLAVOR = ysqlFlavor(BACKEND)!;
type YugabyteProfile = Extract<SpannerConnectionProfile, { backend: 'yugabyte' | 'postgres' }>;

export const omniProfile = (endpoint = LIVE_ENDPOINT): YugabyteProfile =>
  toConnectionProfile({ backend: BACKEND, endpoint }) as YugabyteProfile;

export const OMNI_ENABLED = Boolean(LIVE_ENDPOINT);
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
  await createSpannerClient(profile).instance('default').database(FLAVOR.defaultAdminDatabase).exists!();
  return profile.endpoint;
}
export const requireOrSkipOmni = requireOmni;
