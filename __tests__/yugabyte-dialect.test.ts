/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/** YugabyteDB backend logic that needs no database. */

import { describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import {
  formatSpannerBackendLabel,
  parsePushWorkerProfile,
  resolveConnectionProfile,
  serializePushWorkerProfile,
  toConnectionProfile,
} from '../src/db/connection-profile';
import { createYugabyteClient, getYugabyteGraphDDL, getYugabyteRegistryDDL } from '../src/db/yugabyte/client';
import { bindParams, compileQuery, toYsqlJson } from '../src/db/yugabyte/dialect';
import { parseYugabyteEndpoint, type YugabyteHost } from '../src/db/yugabyte/endpoint';
import { POSTGRES } from '../src/db/yugabyte/flavor';
import { HostPicker } from '../src/db/yugabyte/hosts';
import { watchNode } from '../src/db/yugabyte/watch';
import { GRPC, toYugabyteError } from '../src/db/yugabyte/errors';
import { buildStatements, YugabyteMutationGroup } from '../src/db/yugabyte/mutations';
import { authErrorHint, classifySpannerError } from '../src/db/spanner-preflight';
import { readGlobalConfig, writeConnectionProfile } from '../src/setup/global-config';
import { validateSetupFlags } from '../src/setup/omni';
import { runYugabyteSetup } from '../src/setup/yugabyte';

const text = (sql: string): string => compileQuery(sql).text.replace(/\s+/g, ' ');

/** An error as node-postgres reports it. */
const pg = (code: string, message = 'x'): Error => Object.assign(new Error(message), { code });

describe('GoogleSQL to YSQL', () => {
  it('numbers parameters by first use and reuses repeats', () => {
    const q = compileQuery('SELECT * FROM t WHERE a = @x AND b = @y AND c = @x');
    expect(q.text).toBe('SELECT * FROM t WHERE a = $1 AND b = $2 AND c = $1');
    expect(bindParams(q, { y: 2, x: 1, unused: 9 }, '')).toEqual([1, 2]);
  });

  it('translates IN UNNEST, hints, timestamps and derived tables', () => {
    expect(text('a IN UNNEST(@p)')).toBe('a = ANY($1)');
    expect(text('a NOT IN UNNEST( @p )')).toBe('a <> ALL($1)');
    expect(text("a IN ('x', 'y')")).toBe("a IN ('x', 'y')");
    expect(text('FROM t@{FORCE_INDEX=i} WHERE h = @h')).toBe('FROM t WHERE h = $1');
    expect(text('SELECT CURRENT_TIMESTAMP() AS now')).toBe('SELECT statement_timestamp() AS now');
    expect(text('TIMESTAMP_DIFF(CURRENT_TIMESTAMP(), heartbeat_at, MILLISECOND) AS age_ms')).toBe(
      'trunc(extract(epoch FROM ((statement_timestamp()) - ( heartbeat_at))) * 1000)::int8 AS age_ms'
    );
    expect(text('SELECT COUNT(*) AS n FROM (SELECT DISTINCT a FROM t)')).toBe(
      'SELECT COUNT(*) AS n FROM (SELECT DISTINCT a FROM t) AS derived_1'
    );
    expect(text('SELECT * FROM (SELECT 1 AS a) AS x WHERE a = 1')).not.toContain('derived');
  });

  it('leaves literals, comments and PostgreSQL operators alone', () => {
    expect(text("SELECT '@x IN UNNEST(@y)' -- @z\n FROM t")).toBe("SELECT '@x IN UNNEST(@y)' FROM t");
    expect(text('SELECT score FROM t ORDER BY score')).toBe('SELECT score FROM t ORDER BY score');
    expect(text('a @@ CAST(@q AS tsquery)')).toBe('a @@ CAST($1 AS tsquery)');
  });

  it('refuses what would mean something else in PostgreSQL', () => {
    for (const sql of [
      'GRAPH g MATCH (a)',
      'SELECT SEARCH(t, @q)',
      'SELECT SCORE (t, @q) AS s',
      'SELECT "text"',
      "SELECT 'a\\n'",
      'JOIN UNNEST(@pairs) AS m',
      'TIMESTAMP_DIFF(a, b, SECOND)',
    ]) {
      expect(() => compileQuery(sql), sql).toThrow(/cannot run this query/);
    }
    expect(() => bindParams(compileQuery('a = @x'), {}, 'a = @x')).toThrow(/@x has no value/);
  });

  it('replaces only what PostgreSQL JSON cannot hold', () => {
    const rows = [{ a: 'x\0y', b: 'literal \\u0000', c: '\ud800!', d: '😀 "q" \\ \n' }];
    expect(JSON.parse(toYsqlJson(rows))).toEqual([
      { a: 'x\uFFFDy', b: 'literal \\u0000', c: '\uFFFD!', d: '😀 "q" \\ \n' },
    ]);
  });
});

describe('mutations', () => {
  const group = (fn: (g: YugabyteMutationGroup) => void): YugabyteMutationGroup => {
    const g = new YugabyteMutationGroup();
    fn(g);
    return g;
  };

  it('merges independent groups but keeps the order of writes to one row', () => {
    const files = Array.from({ length: 50 }, (_, i) =>
      group((g) => {
        g.deleteRows('registry_files', [['r', `old${i}`]]);
        g.upsert('registry_files', { repo_id: 'r', file_path: `new${i}`, fingerprint: 'f' });
      })
    );
    expect(buildStatements(files.flatMap((g) => g.mutations), { coalesce: true })).toHaveLength(2);

    const sameRow = group((g) => {
      g.upsert('project_metadata', { key: 'k', value: '1', updated_at: 1 });
      g.deleteRows('project_metadata', ['k']);
      g.upsert('project_metadata', { key: 'k', value: '2', updated_at: 1 });
    });
    expect(buildStatements(sameRow.mutations, { coalesce: true }).map((s) => s.text.split(' ')[0])).toEqual([
      'INSERT', 'DELETE', 'INSERT',
    ]);
  });

  it('keeps the last write when a batch repeats a key', () => {
    const g = group((m) => m.upsert('project_metadata', [
      { key: 'k', value: '1', updated_at: 1 },
      { key: 'k', value: '2', updated_at: 1 },
    ]));
    const [s] = buildStatements(g.mutations, { coalesce: true });
    expect(JSON.parse(s!.values[0])).toEqual([{ key: 'k', value: '2', updated_at: 1 }]);
  });

  it('rejects partial keys and unknown tables', () => {
    expect(() => group((g) => g.deleteRows('edges', ['a']))).toThrow(/full key/);
    expect(() => group((g) => g.deleteRows('nope', ['a']))).toThrow(/unknown table/);
  });
});

describe('endpoint and config', () => {
  it('normalizes and round-trips', () => {
    const p = parseYugabyteEndpoint('db.example.com');
    expect(p).toMatchObject({ hosts: [{ host: 'db.example.com', port: 5433 }], user: 'yugabyte', sslMode: 'verify-full' });
    expect(parseYugabyteEndpoint(p.normalized)).toEqual(p);
    expect(parseYugabyteEndpoint('localhost:5433').sslMode).toBe('disable');
    expect(parseYugabyteEndpoint('postgres://a%40b@[::1]:6000/admin')).toMatchObject({
      hosts: [{ host: '::1', port: 6000 }], user: 'a@b', adminDatabase: 'admin', address: '[::1]:6000',
    });
  });

  it('takes several nodes of one cluster', () => {
    const p = parseYugabyteEndpoint('postgresql://cg@yb1,yb2:5434,[::1]:6000/admin?sslmode=require');
    expect(p).toMatchObject({
      hosts: [{ host: 'yb1', port: 5433 }, { host: 'yb2', port: 5434 }, { host: '::1', port: 6000 }],
      user: 'cg', adminDatabase: 'admin', sslMode: 'require', address: 'yb1:5433,yb2:5434,[::1]:6000',
    });
    expect(parseYugabyteEndpoint(p.normalized)).toEqual(p);
    expect(parseYugabyteEndpoint('localhost:1,127.0.0.1:2').sslMode).toBe('disable');
    // One remote node is enough to need TLS.
    expect(parseYugabyteEndpoint('localhost,yb2').sslMode).toBe('verify-full');
  });

  it('rejects bad input, and never repeats a password', () => {
    for (const bad of ['', 'http://x', 'a:b:c', 'h1,', 'h1,h2:0', 'h?foo=1', 'h?sslmode=prefer', 'h:0']) {
      expect(() => parseYugabyteEndpoint(bad), bad).toThrow();
    }
    for (const leaky of ['postgresql://u:hunter2@h', 'postgresql://u:hunter2@h1,h2', 'postgresql://a@h1,u:hunter2@h2', 'postgresql://u:hunter2@h:bad', 'h?password=hunter2']) {
      let message = '';
      try { parseYugabyteEndpoint(leaky); } catch (e) { message = (e as Error).message; }
      expect(message, leaky).not.toBe('');
      expect(message).not.toContain('hunter2');
      expect(formatSpannerBackendLabel({ backend: 'yugabyte', endpoint: leaky })).not.toContain('hunter2');
    }
  });

  it('resolves from env, survives the config file, and reaches push workers', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-yb-cfg-'));
    const env = { XDG_CONFIG_HOME: dir, APPDATA: dir };
    try {
      const fromEnv = resolveConnectionProfile({
        ...env, SPANNERCG_SPANNER_BACKEND: 'yugabyte', SPANNERCG_SPANNER_ENDPOINT: 'yb.internal:5433',
      })!;
      expect(fromEnv.source).toBe('env');
      expect(formatSpannerBackendLabel(fromEnv.profile)).toBe('yugabyte @ yb.internal:5433');
      writeConnectionProfile({ backend: 'cloud', instance: 'i', project: 'p' }, {}, env);
      writeConnectionProfile(fromEnv.profile, { registryDatabase: 'reg' }, env);
      expect(resolveConnectionProfile(env)).toEqual({ profile: fromEnv.profile, source: 'file', registryDatabase: 'reg' });
      expect(readGlobalConfig(env)).toMatchObject({ backend: 'yugabyte', instance: undefined, project: undefined });
      expect(parsePushWorkerProfile(serializePushWorkerProfile(fromEnv.profile))).toEqual(fromEnv.profile);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    expect(() => toConnectionProfile({ backend: 'yugabyte', instance: 'prod' })).toThrow(/endpoint only/);
  });

  it('validates setup flags', () => {
    expect(validateSetupFlags({ backend: 'yugabyte' })).toEqual({ ok: true, mode: 'yugabyte' });
    expect(validateSetupFlags({ backend: 'yugabyte', project: 'p' }).ok).toBe(false);
    expect(validateSetupFlags({ backend: 'yugabyte', endpoint: 'postgresql://u:pw@h' }).ok).toBe(false);
  });

  it('saves nothing when setup cannot connect', async () => {
    let wrote = false;
    const errors: string[] = [];
    const result = await runYugabyteSetup({
      prompt: {
        intro() {}, outro() {}, info() {}, error: (m) => { errors.push(m); },
        text: async () => '', confirm: async () => true, task: (_s, work) => work(),
      },
      readConfig: () => ({}),
      writeProfile: () => { wrote = true; return ''; },
      bootstrapRegistry: async () => { throw toYugabyteError(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })); },
      nonInteractive: true,
    });
    expect(result.status).toBe('bootstrap-failed');
    expect(errors.join()).toMatch(/Could not reach YugabyteDB \(yugabyte @ localhost:5433\)/);
    expect(wrote).toBe(false);
  });
});

describe('nodes', () => {
  it('spreads connections and skips a node that failed until its pause is over', () => {
    let now = 0;
    const [a, b, c] = ['a', 'b', 'c'].map((host) => ({ host, port: 1 })) as [YugabyteHost, YugabyteHost, YugabyteHost];
    const nodes = new HostPicker([a, b, c], () => now, () => 0);
    const pick = (n: number): string => Array.from({ length: n }, () => nodes.pick().host).join('');
    expect(pick(4)).toBe('abca');
    nodes.failed(b);
    expect(pick(3)).toBe('cac');
    now = 1000;
    nodes.failed(a);
    nodes.failed(c);
    expect(pick(1)).toBe('b'); // all down: the one that failed first
    now = 30_000;
    expect(pick(2)).toBe('bb');
    nodes.connected(c);
    expect(pick(2)).toBe('cb');
  });

  it('logs in with SPANNERCG_YUGABYTE_PASSWORD', async () => {
    // Asks for a cleartext password, records it and rejects the login.
    let sent: string | undefined;
    const server = net.createServer((s) => {
      s.on('error', () => undefined).on('data', (d) => {
        if (d[0] !== 0x70) { // not a password message, so the startup packet
          s.write(Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 3]));
          return;
        }
        sent = d.toString('utf8', 5, d.length - 1);
        const fields = Buffer.from('SFATAL\0C28P01\0Mrejected\0\0');
        const head = Buffer.from([0x45, 0, 0, 0, 0]);
        head.writeInt32BE(fields.length + 4, 1);
        s.end(Buffer.concat([head, fields]));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    vi.stubEnv('SPANNERCG_YUGABYTE_PASSWORD', 'from-env');
    try {
      const { port } = server.address() as net.AddressInfo;
      const db = createYugabyteClient(`postgresql://u@127.0.0.1:${port}`).instance('').database('d');
      await expect(db.run({ sql: 'SELECT 1' })).rejects.toMatchObject({ code: GRPC.UNAUTHENTICATED });
      expect(sent).toBe('from-env');
    } finally {
      vi.unstubAllEnvs();
      server.close();
    }
  });

  it('notices a node that accepts connections but never answers, and leaves a live one alone', async () => {
    const listen = async (onData: (s: net.Socket) => void): Promise<{ port: number; close(): void }> => {
      const sockets = new Set<net.Socket>();
      const server = net.createServer((s) => {
        sockets.add(s);
        s.on('error', () => undefined).on('data', () => onData(s));
      });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      return {
        port: (server.address() as net.AddressInfo).port,
        close: () => { server.close(); for (const s of sockets) s.destroy(); },
      };
    };
    const live = await listen((s) => s.write('N'));
    const frozen = await listen(() => undefined);
    const gone: string[] = [];
    const stops = [
      watchNode({ host: '127.0.0.1', port: live.port }, () => gone.push('live'), 30),
      watchNode({ host: '127.0.0.1', port: frozen.port }, () => gone.push('frozen'), 30),
    ];
    try {
      await new Promise((r) => setTimeout(r, 500));
      expect(gone).toEqual(['frozen']);
    } finally {
      for (const stop of stops) stop();
      live.close();
      frozen.close();
    }
  });
});

describe('errors', () => {
  it('maps to the gRPC codes the stores branch on', () => {
    expect(toYugabyteError(pg('3D000')).code).toBe(GRPC.NOT_FOUND);
    expect(toYugabyteError(pg('42P01')).code).toBe(GRPC.NOT_FOUND);
    expect(toYugabyteError(pg('23505')).code).toBe(GRPC.ALREADY_EXISTS);
    expect(toYugabyteError(pg('40001')).code).toBe(GRPC.ABORTED);
    expect(toYugabyteError(pg('57014')).code).toBe(GRPC.DEADLINE_EXCEEDED);
    expect(toYugabyteError(pg('XX000', 'schema version mismatch for table')).code).toBe(GRPC.ABORTED);
    expect(toYugabyteError(pg('XX000', 'GetTransactionStatus RPC (request call id 193368) to 172.18.0.4:9100 timed out after 5.000s')).code).toBe(GRPC.UNAVAILABLE);
    const refused = toYugabyteError(new AggregateError([pg('ECONNREFUSED', 'connect ECONNREFUSED ::1:5433')]));
    expect(refused).toMatchObject({ code: GRPC.UNAVAILABLE, message: 'connect ECONNREFUSED ::1:5433' });
    expect(toYugabyteError(refused)).toBe(refused);
  });

  it('explains a cluster with no free connections', () => {
    const err = toYugabyteError(pg('53300', 'sorry, too many clients already'));
    const msg = classifySpannerError(err, { backend: 'yugabyte', instance: 'default', endpoint: 'localhost' });
    expect(msg).toMatch(/no free connections.*ysql_max_connections.*--callhome=false/);
  });

  it('never sends a YugabyteDB user to gcloud', () => {
    const err = toYugabyteError(pg('28P01', 'password authentication failed for user "x"'));
    const cfg = { backend: 'yugabyte' as const, instance: 'default', endpoint: 'localhost' };
    for (const msg of [authErrorHint(err)!, classifySpannerError(err, cfg)]) {
      expect(msg).toContain('SYMBOLSPAN_YUGABYTE_PASSWORD');
      expect(msg).not.toContain('gcloud');
    }
  });
});

describe('PostgreSQL', () => {
  const cfg = { backend: 'postgres' as const, instance: 'default', endpoint: 'localhost' };

  it('has its own defaults, and keeps its backend through the profile', () => {
    const profile = toConnectionProfile({ backend: 'postgres' });
    expect(profile).toMatchObject({
      backend: 'postgres',
      endpoint: 'postgresql://postgres@localhost:5432/postgres?sslmode=disable',
    });
    expect(toConnectionProfile(profile)).toEqual(profile);
    expect(formatSpannerBackendLabel(profile)).toBe('postgres @ localhost:5432');
    expect(validateSetupFlags({ backend: 'postgres' })).toEqual({ ok: true, mode: 'postgres' });
    expect(validateSetupFlags({ backend: 'postgres', project: 'p' }).ok).toBe(false);
  });

  it('takes one host, because standbys refuse writes', () => {
    expect(() => parseYugabyteEndpoint('a:5432,b:5432', POSTGRES)).toThrow(/only one host/);
  });

  it('names its own settings when a login or a connection fails', () => {
    const login = toYugabyteError(pg('28P01', 'password authentication failed for user "x"'), POSTGRES);
    for (const msg of [authErrorHint(login)!, classifySpannerError(login, cfg)]) {
      expect(msg).toContain('SYMBOLSPAN_POSTGRES_PASSWORD');
      expect(msg).not.toMatch(/gcloud|yugabyte/i);
    }
    const full = classifySpannerError(toYugabyteError(pg('53300', 'sorry, too many clients already')), cfg);
    expect(full).toMatch(/SYMBOLSPAN_POSTGRES_POOL_SIZE, or raise max_connections/);
    expect(full).not.toMatch(/yugabyte/i);
  });

  it('is named when a YugabyteDB connection reaches it', () => {
    const err = toYugabyteError(pg('42704', 'unrecognized configuration parameter "yb_fetch_size_limit"'));
    expect(classifySpannerError(err, { ...cfg, backend: 'yugabyte' })).toContain('--backend postgres');
  });

  it('gets no YugabyteDB syntax in its schema', () => {
    const ddl = [...getYugabyteGraphDDL('postgres'), ...getYugabyteRegistryDDL('postgres')];
    expect(ddl).toHaveLength(getYugabyteGraphDDL().length + getYugabyteRegistryDDL().length);
    expect(ddl.join()).not.toMatch(/NONCONCURRENTLY|ybgin|INCLUDE/);
    expect(ddl).toContain('CREATE INDEX IF NOT EXISTS idx_nodes_qualified_name ON nodes USING hash (qualified_name)');
    expect(ddl).toContain('CREATE INDEX IF NOT EXISTS defs_by_symbol ON symbol_defs (symbol_hash ASC)');
  });
});
