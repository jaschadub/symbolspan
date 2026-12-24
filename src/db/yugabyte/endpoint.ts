/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * YugabyteDB (YSQL) endpoint parsing.
 *
 * An endpoint is a `postgresql://` URL, or a bare `host[:port]`, and may list
 * several nodes of one cluster separated by commas, as in libpq. It is echoed
 * in status output, error messages and the machine config file, so it may
 * never carry a password: that comes from SPANNERCG_YUGABYTE_PASSWORD,
 * PGPASSWORD or ~/.pgpass at connect time.
 *
 * TLS defaults to off for loopback and `verify-full` for every other host; an
 * unencrypted remote connection has to be asked for with `sslmode=disable`.
 */

import { SpannerConfigError } from '../connection-profile';

export const DEFAULT_YUGABYTE_PORT = 5433;
export const DEFAULT_YUGABYTE_USER = 'yugabyte';
/** Database used for CREATE/DROP DATABASE and existence checks. */
export const DEFAULT_YUGABYTE_ADMIN_DATABASE = 'yugabyte';
export const DEFAULT_YUGABYTE_ENDPOINT = `localhost:${DEFAULT_YUGABYTE_PORT}`;

const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'] as const;
export type YugabyteSslMode = (typeof SSL_MODES)[number];

export interface YugabyteHost {
  readonly host: string;
  readonly port: number;
}

export interface ParsedYugabyteEndpoint {
  /** Nodes of one cluster, all interchangeable. Never empty. */
  readonly hosts: readonly YugabyteHost[];
  readonly user: string;
  readonly adminDatabase: string;
  readonly sslMode: YugabyteSslMode;
  /** Path to a CA certificate (PEM). */
  readonly sslRootCert?: string;
  /** Canonical URL; parses back to the same value. */
  readonly normalized: string;
  /** `host:port[,host:port…]`, for display. */
  readonly address: string;
}

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host);
}

function decode(part: string, label: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    throw new SpannerConfigError(`Invalid YugabyteDB endpoint: malformed percent-encoding in the ${label}.`);
  }
}

function parseHost(raw: string): YugabyteHost {
  let url: URL;
  try {
    url = new URL(`postgresql://${raw}`);
  } catch {
    throw new SpannerConfigError('Invalid YugabyteDB endpoint: expected host:port in the list of nodes.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host.includes('%')) {
    throw new SpannerConfigError('Invalid YugabyteDB endpoint: empty or malformed hostname.');
  }
  const port = url.port ? Number(url.port) : DEFAULT_YUGABYTE_PORT;
  if (port < 1) throw new SpannerConfigError('Invalid YugabyteDB endpoint: port must be between 1 and 65535.');
  return { host, port };
}

const formatHost = ({ host, port }: YugabyteHost): string => `${host.includes(':') ? `[${host}]` : host}:${port}`;

export function parseYugabyteEndpoint(raw: string): ParsedYugabyteEndpoint {
  const input = typeof raw === 'string' ? raw.trim() : '';
  if (!input) {
    throw new SpannerConfigError(
      'YugabyteDB endpoint cannot be empty (expected host:port or postgresql://user@host:5433).'
    );
  }
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(input)?.[1]?.toLowerCase();
  if (scheme && scheme !== 'postgresql' && scheme !== 'postgres') {
    throw new SpannerConfigError(
      `Invalid YugabyteDB endpoint: unsupported URL scheme "${scheme}://" (use postgresql://user@host:5433).`
    );
  }
  // URL knows one host only, so the list of nodes is taken out first.
  const rest = scheme ? input.slice(input.indexOf('://') + 3) : input;
  const authority = /^[^/?#]*/.exec(rest)![0];
  const nodesAt = authority.lastIndexOf('@') + 1;
  const nodes = authority.slice(nodesAt).split(',');
  let url: URL;
  try {
    url = new URL(`postgresql://${authority.slice(0, nodesAt)}node${rest.slice(authority.length)}`);
  } catch {
    // Deliberately does not echo the input: it may contain a password.
    throw new SpannerConfigError(
      'Invalid YugabyteDB endpoint: expected host:port or postgresql://user@host:5433.'
    );
  }
  if (url.password || url.searchParams.has('password')) {
    throw new SpannerConfigError(
      'The YugabyteDB endpoint must not contain a password, because it is saved to disk and shown in status output. ' +
      'Remove it and set SPANNERCG_YUGABYTE_PASSWORD (or PGPASSWORD, or use ~/.pgpass).'
    );
  }

  const hosts = nodes.map((n) => parseHost(n.trim()));

  for (const key of url.searchParams.keys()) {
    if (key !== 'sslmode' && key !== 'sslrootcert') {
      throw new SpannerConfigError(
        `Invalid YugabyteDB endpoint: unsupported parameter "${key}" (supported: sslmode, sslrootcert).`
      );
    }
  }
  const defaultMode: YugabyteSslMode = hosts.every((h) => isLoopback(h.host)) ? 'disable' : 'verify-full';
  const sslMode = (url.searchParams.get('sslmode') ?? defaultMode) as YugabyteSslMode;
  if (!SSL_MODES.includes(sslMode)) {
    throw new SpannerConfigError(
      `Invalid YugabyteDB endpoint: sslmode="${sslMode}" (expected ${SSL_MODES.join(', ')}).`
    );
  }
  const sslRootCert = url.searchParams.get('sslrootcert') || undefined;
  const user = decode(url.username, 'user name') || DEFAULT_YUGABYTE_USER;
  const adminDatabase = decode(url.pathname.replace(/^\//, ''), 'database name') || DEFAULT_YUGABYTE_ADMIN_DATABASE;

  const address = hosts.map(formatHost).join(',');
  const query = new URLSearchParams({ sslmode: sslMode, ...(sslRootCert ? { sslrootcert: sslRootCert } : {}) });
  return {
    hosts,
    user,
    adminDatabase,
    sslMode,
    ...(sslRootCert ? { sslRootCert } : {}),
    normalized: `postgresql://${encodeURIComponent(user)}@${address}/${encodeURIComponent(adminDatabase)}?${query}`,
    address,
  };
}
