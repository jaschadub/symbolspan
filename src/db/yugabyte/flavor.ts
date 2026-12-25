/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * The databases this driver talks to. YugabyteDB's YSQL is PostgreSQL's SQL and
 * wire protocol, so both use the same queries; what differs is listed here, in
 * the indexes (toPostgresDdl in client.ts) and in CREATE DATABASE (same file).
 */

export type YsqlBackend = 'yugabyte' | 'postgres';

export interface YsqlFlavor {
  readonly backend: YsqlBackend;
  /** For messages. */
  readonly name: string;
  readonly defaultPort: number;
  readonly defaultUser: string;
  /** Database used for CREATE/DROP DATABASE and existence checks. */
  readonly defaultAdminDatabase: string;
  readonly passwordVariable: string;
  readonly poolSizeVariable: string;
  /** Every node accepts writes, so an endpoint may list several. */
  readonly multiNode: boolean;
}

export const YUGABYTE: YsqlFlavor = {
  backend: 'yugabyte',
  name: 'YugabyteDB',
  defaultPort: 5433,
  defaultUser: 'yugabyte',
  defaultAdminDatabase: 'yugabyte',
  passwordVariable: 'SPANNERCG_YUGABYTE_PASSWORD',
  poolSizeVariable: 'SPANNERCG_YUGABYTE_POOL_SIZE',
  multiNode: true,
};

export const POSTGRES: YsqlFlavor = {
  backend: 'postgres',
  name: 'PostgreSQL',
  defaultPort: 5432,
  defaultUser: 'postgres',
  defaultAdminDatabase: 'postgres',
  passwordVariable: 'SPANNERCG_POSTGRES_PASSWORD',
  poolSizeVariable: 'SPANNERCG_POSTGRES_POOL_SIZE',
  multiNode: false,
};

/** The flavor for a backend kind, or null for Spanner. */
export function ysqlFlavor(backend: string | null | undefined): YsqlFlavor | null {
  if (backend === 'yugabyte') return YUGABYTE;
  return backend === 'postgres' ? POSTGRES : null;
}
