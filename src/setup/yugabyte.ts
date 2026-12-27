/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * `symbolspan setup --backend yugabyte|postgres`: point this machine at a
 * YugabyteDB cluster or a PostgreSQL server. Validates the endpoint, creates the catalog database if it is
 * missing (which also proves the credentials work), and only then saves the
 * connection. No Google Cloud calls. A password is never prompted for or saved.
 */

import {
  formatSpannerBackendLabel,
  toConnectionProfile,
  type SpannerConnectionProfile,
} from '../db/connection-profile';
import { defaultEndpoint } from '../db/yugabyte/endpoint';
import { ysqlFlavor, type YsqlBackend } from '../db/yugabyte/flavor';
import { classifyYugabyteError } from '../db/yugabyte/guidance';
import { REGISTRY_DEFAULT_DATABASE, RegistryStore, type RegistryConfig } from '../registry/registry-store';
import type { GlobalSpannerConfig } from './global-config';
import type { OmniPrompter } from './omni';

export interface YugabyteSetupDeps {
  /** Default 'yugabyte'. */
  backend?: YsqlBackend;
  prompt: OmniPrompter;
  readConfig(): GlobalSpannerConfig;
  writeProfile(profile: SpannerConnectionProfile, opts?: { registryDatabase?: string }): string;
  bootstrapRegistry?(coords: RegistryConfig): Promise<{ repoCount: number }>;
  installAgents?: () => Promise<void>;
  endpoint?: string;
  registryDatabase?: string;
  nonInteractive?: boolean;
}

export type YugabyteSetupResult =
  | { status: 'complete'; configPath: string; repoCount: number }
  | { status: 'cancelled' }
  | { status: 'invalid-endpoint' | 'bootstrap-failed'; message: string };

async function defaultBootstrap(coords: RegistryConfig): Promise<{ repoCount: number }> {
  const store = await RegistryStore.openOrCreate(coords);
  try {
    return { repoCount: (await store.listRepos()).length };
  } finally {
    await store.close().catch(() => undefined);
  }
}

export async function runYugabyteSetup(deps: YugabyteSetupDeps): Promise<YugabyteSetupResult> {
  const { prompt, backend = 'yugabyte' } = deps;
  const flavor = ysqlFlavor(backend)!;
  const fallbackEndpoint = defaultEndpoint(flavor);
  prompt.intro(`Connect this machine to ${flavor.name}`);

  const existing = deps.readConfig();
  const savedEndpoint = existing.backend === backend ? existing.endpoint : undefined;
  let endpoint = deps.endpoint?.trim() || savedEndpoint || fallbackEndpoint;
  let registryDatabase = deps.registryDatabase?.trim() || existing.registryDatabase || REGISTRY_DEFAULT_DATABASE;

  if (existing.backend && existing.backend !== backend) {
    prompt.info(`This machine is currently configured for ${formatSpannerBackendLabel(existing)}; setup will replace that.`);
  }
  if (!deps.nonInteractive) {
    const typed = await prompt.text({
      message: `${flavor.name} endpoint (host:port or postgresql://user@host:${flavor.defaultPort}, without a password)`,
      initialValue: endpoint,
      placeholder: fallbackEndpoint,
    });
    if (typeof typed === 'symbol') return { status: 'cancelled' };
    endpoint = typed.trim() || fallbackEndpoint;
    const typedDb = await prompt.text({ message: 'Catalog database name', initialValue: registryDatabase });
    if (typeof typedDb === 'symbol') return { status: 'cancelled' };
    registryDatabase = typedDb.trim() || REGISTRY_DEFAULT_DATABASE;
  }

  let profile: SpannerConnectionProfile;
  try {
    profile = toConnectionProfile({ backend, endpoint });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    prompt.error(message);
    return { status: 'invalid-endpoint', message };
  }
  const label = formatSpannerBackendLabel(profile);

  const coords: RegistryConfig = { ...profile, database: registryDatabase };
  let repoCount: number;
  try {
    const bootstrap = deps.bootstrapRegistry ?? defaultBootstrap;
    ({ repoCount } = await prompt.task(`Opening catalog database "${registryDatabase}" on ${label}…`, () => bootstrap(coords)));
  } catch (err) {
    const message = classifyYugabyteError(err, coords);
    prompt.error(message);
    return { status: 'bootstrap-failed', message };
  }

  const configPath = deps.writeProfile(profile, { registryDatabase });
  prompt.info(
    `Connected to ${label} — catalog "${registryDatabase}" is ready ` +
    `(${repoCount} ${repoCount === 1 ? 'repository' : 'repositories'}).`
  );
  prompt.info(`Saved to ${configPath}.`);

  if (deps.installAgents && !deps.nonInteractive) {
    const install = await prompt.confirm({
      message: 'Add the symbolspan server to your coding agents now?',
      initialValue: true,
    });
    if (install === true) await deps.installAgents();
  }
  prompt.outro('Ready. Index a repo:  cd <repo> && symbolspan index');
  return { status: 'complete', configPath, repoCount };
}
