/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * SQLSTATE / socket error → gRPC status code. The shared stores branch on
 * gRPC codes (5 = create the database, 6 = already registered, 10/14 = retry),
 * so every error leaving the YugabyteDB driver carries one in `code`, with the
 * original kept in `sqlState`.
 */

import { publicEnvName } from '../../env-names';
import { YUGABYTE, type YsqlFlavor } from './flavor';

export const GRPC = {
  UNKNOWN: 2,
  INVALID_ARGUMENT: 3,
  DEADLINE_EXCEEDED: 4,
  NOT_FOUND: 5,
  ALREADY_EXISTS: 6,
  PERMISSION_DENIED: 7,
  RESOURCE_EXHAUSTED: 8,
  FAILED_PRECONDITION: 9,
  ABORTED: 10,
  UNAVAILABLE: 14,
  UNAUTHENTICATED: 16,
} as const;

/** SQLSTATE when a node, database or user has no connection slot left. */
export const TOO_MANY_CONNECTIONS = '53300';

const BY_SQLSTATE: Record<string, number> = {
  '23502': GRPC.FAILED_PRECONDITION, // not_null_violation
  '23503': GRPC.NOT_FOUND, // foreign_key_violation: Spanner reports a missing interleave parent the same way
  '23505': GRPC.ALREADY_EXISTS, // unique_violation
  '3D000': GRPC.NOT_FOUND, // invalid_catalog_name
  '42P01': GRPC.NOT_FOUND, // undefined_table
  '42P04': GRPC.ALREADY_EXISTS, // duplicate_database
  '42501': GRPC.PERMISSION_DENIED,
  '25P03': GRPC.UNAVAILABLE, // idle_in_transaction_session_timeout
  '28000': GRPC.UNAUTHENTICATED,
  '28P01': GRPC.UNAUTHENTICATED,
  '40001': GRPC.ABORTED, // serialization_failure, including YugabyteDB read restarts
  '40P01': GRPC.ABORTED, // deadlock_detected
  '55006': GRPC.ABORTED, // object_in_use: another session is creating or dropping databases
  '57014': GRPC.DEADLINE_EXCEEDED, // query_canceled (statement_timeout)
  '57P01': GRPC.UNAVAILABLE, // admin_shutdown
  '57P02': GRPC.UNAVAILABLE,
  '57P03': GRPC.UNAVAILABLE, // cannot_connect_now
};
const BY_CLASS: Record<string, number> = {
  '08': GRPC.UNAVAILABLE, // connection_exception
  '22': GRPC.INVALID_ARGUMENT, // data_exception
  '53': GRPC.RESOURCE_EXHAUSTED,
};

const SOCKET_RE =
  /ECONNREFUSED|ECONNRESET|EPIPE|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|Connection terminated|connection ended|timeout exceeded when trying to connect|timeout expired|Client has encountered a connection error/i;
/** Internal errors YugabyteDB documents as "retry the transaction". */
const YB_RETRY_RE =
  /catalog snapshot used for this transaction has been invalidated|schema version mismatch|Catalog Version Mismatch|Restart read required|tuple concurrently updated/i;
/** A node waiting on another one that has just gone down. Not a conflict: if it
 *  answers a COMMIT, the outcome is unknown, as with a lost connection. */
const YB_NODE_DOWN_RE = /\bRPC \(request call id \d+\) to \S+ timed out/;
const TLS_RE = /certificate|does not support SSL|self[- ]signed/i;

/** What authErrorHint recognizes a rejected login by, after the database's name. */
export const LOGIN_REJECTED = ' rejected the login: ';

export interface YugabyteError extends Error {
  code: number;
  sqlState?: string;
}

function messageOf(err: unknown): string {
  // A refused `localhost` is an AggregateError (one per address) with no message.
  const nested = (err as { errors?: unknown[] })?.errors;
  if (Array.isArray(nested) && nested.length > 0) return nested.map(messageOf).join('; ');
  return err instanceof Error ? err.message : String(err);
}

/** Tag an error with its gRPC code. Idempotent. */
export function toYugabyteError(err: unknown, flavor: YsqlFlavor = YUGABYTE): YugabyteError {
  const raw = err as { code?: unknown; sqlState?: string };
  if (err instanceof Error && typeof raw.code === 'number') return err as YugabyteError;
  const original = typeof raw?.code === 'string' ? raw.code : undefined;
  let message = messageOf(err);
  const sqlState = original && /^[0-9A-Z]{5}$/.test(original) ? original : undefined;

  let code: number = GRPC.UNKNOWN;
  if (YB_RETRY_RE.test(message)) code = GRPC.ABORTED;
  else if (YB_NODE_DOWN_RE.test(message)) code = GRPC.UNAVAILABLE;
  else if (sqlState) code = BY_SQLSTATE[sqlState] ?? BY_CLASS[sqlState.slice(0, 2)] ?? GRPC.UNKNOWN;
  else if (/Query read timeout/i.test(message)) code = GRPC.DEADLINE_EXCEEDED;
  else if (/password|SASL|SCRAM/i.test(message)) code = GRPC.UNAUTHENTICATED;
  else if (TLS_RE.test(message)) code = GRPC.FAILED_PRECONDITION;
  else if (SOCKET_RE.test(`${original ?? ''} ${message}`)) code = GRPC.UNAVAILABLE;

  if (code === GRPC.UNAUTHENTICATED) {
    message =
      `${flavor.name}${LOGIN_REJECTED}${message}. Check the user in the endpoint, and set ` +
      `${publicEnvName(flavor.passwordVariable)}, PGPASSWORD or ~/.pgpass.`;
  }

  if (message.includes('"yb_fetch_size_limit"')) {
    // openPool sets it on every connection, so any other server refuses the first one.
    code = GRPC.FAILED_PRECONDITION;
    message =
      'This is a PostgreSQL server, not YugabyteDB. Run `symbolspan setup --backend postgres`, or set ' +
      'SYMBOLSPAN_SPANNER_BACKEND=postgres.';
  }

  const out = new Error(message, { cause: err }) as YugabyteError;
  out.code = code;
  if (sqlState) out.sqlState = sqlState;
  return out;
}

/** Whether the pooled connection may be unusable after this error. */
export function breaksConnection(err: YugabyteError): boolean {
  return err.code === GRPC.UNAVAILABLE || err.sqlState === undefined;
}
