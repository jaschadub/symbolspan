/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/** One actionable sentence for each way a YugabyteDB connection fails. */

import { formatSpannerBackendLabel, type SpannerCoordsLike } from '../connection-profile';
import { GRPC } from './errors';

export function classifyYugabyteError(err: unknown, cfg: SpannerCoordsLike & { database?: string }): string {
  const label = formatSpannerBackendLabel(cfg);
  const e = err as { grpcCode?: number; code?: number };
  const message = err instanceof Error ? err.message : String(err);
  switch (e?.grpcCode ?? e?.code) {
    case GRPC.UNAUTHENTICATED:
      return `${message} (${label})`;
    case GRPC.PERMISSION_DENIED:
      return (
        `The YugabyteDB user on ${label} lacks a privilege: ${message}. Indexing a new repo needs CREATEDB; ` +
        'reading needs SELECT on the catalog and graph databases.'
      );
    case GRPC.UNAVAILABLE:
      return `Could not reach YugabyteDB (${label}): ${message}. Check that the cluster is running and the YSQL port (default 5433) is reachable.`;
    case GRPC.DEADLINE_EXCEEDED:
      return (
        `YugabyteDB (${label}) did not answer in time. Nothing was corrupted — this update did not land, ` +
        'and the next run picks up where this one left off.'
      );
    case GRPC.NOT_FOUND:
      return `Database "${cfg.database ?? 'default'}" is missing on YugabyteDB (${label}) — run \`spannercg setup --backend yugabyte\`, then \`spannercg index\`.`;
    case GRPC.FAILED_PRECONDITION:
      if (/certificate|SSL/i.test(message)) {
        return (
          `TLS to YugabyteDB (${label}) failed: ${message}. Add ?sslrootcert=/path/to/ca.crt to the endpoint, ` +
          'or ?sslmode=disable if the cluster does not use TLS.'
        );
      }
  }
  return `YugabyteDB (${label}) failed: ${message}`;
}
