/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/** One actionable sentence for each way a YugabyteDB or PostgreSQL connection fails. */

import { formatSpannerBackendLabel, type SpannerCoordsLike } from '../connection-profile';
import { publicEnvName } from '../../env-names';
import { YUGABYTE, ysqlFlavor } from './flavor';
import { GRPC, TOO_MANY_CONNECTIONS } from './errors';

export function classifyYugabyteError(err: unknown, cfg: SpannerCoordsLike & { database?: string }): string {
  const flavor = ysqlFlavor(cfg.backend) ?? YUGABYTE;
  const { name } = flavor;
  const yugabyte = flavor === YUGABYTE;
  const label = formatSpannerBackendLabel(cfg);
  const e = err as { grpcCode?: number; code?: number };
  const message = err instanceof Error ? err.message : String(err);
  switch (e?.grpcCode ?? e?.code) {
    case GRPC.UNAUTHENTICATED:
      return `${message} (${label})`;
    case GRPC.PERMISSION_DENIED:
      return (
        `The ${name} user on ${label} lacks a privilege: ${message}. Indexing a new repo needs CREATEDB; ` +
        'reading needs SELECT on the catalog and graph databases.'
      );
    case GRPC.UNAVAILABLE:
      return `Could not reach ${name} (${label}): ${message}. Check that the server is running and its port (default ${flavor.defaultPort}) is reachable.`;
    case GRPC.RESOURCE_EXHAUSTED:
      if ((err as { sqlState?: string }).sqlState !== TOO_MANY_CONNECTIONS) break;
      return (
        `${name} (${label}) has no free connections: ${message}. Try again when other work has finished, lower ` +
        `${publicEnvName(flavor.poolSizeVariable)}, or raise ${yugabyte ? 'ysql_max_connections' : 'max_connections'}.` +
        (yugabyte ? ' If nothing else is running, start yugabyted with --callhome=false (see the README).' : '')
      );
    case GRPC.DEADLINE_EXCEEDED:
      return (
        `${name} (${label}) did not answer in time. Nothing was corrupted — this update did not land, ` +
        'and the next run picks up where this one left off.'
      );
    case GRPC.NOT_FOUND:
      return `Database "${cfg.database ?? 'default'}" is missing on ${name} (${label}) — run \`symbolspan setup --backend ${flavor.backend}\`, then \`symbolspan index\`.`;
    case GRPC.FAILED_PRECONDITION:
      if (/certificate|SSL/i.test(message)) {
        return (
          `TLS to ${name} (${label}) failed: ${message}. Add ?sslrootcert=/path/to/ca.crt to the endpoint, ` +
          'or ?sslmode=disable if the server does not use TLS.'
        );
      }
  }
  return `${name} (${label}) failed: ${message}`;
}
