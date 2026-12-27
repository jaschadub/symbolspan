/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * A lookup that could not be done must not pass for an answer: `explore`,
 * `node` and `uses` printed "unreachable" and exited 0 when the database was
 * down. The CLI part runs the built binary against a port where nothing listens.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RepoRouter } from '../src/mcp/repo-router';
import { ToolHandler } from '../src/mcp/tools';
import { isUnanswered } from '../src/mcp/unanswered';
import { renderUses } from '../src/mcp/uses-across-repos';

const BIN = path.resolve(__dirname, '../dist/bin/codegraph.js');

describe('agent tools', () => {
  const handlerFor = (listRepos: () => Promise<never[]>): ToolHandler => {
    const handler = new ToolHandler(null);
    handler.setRepoRouter(new RepoRouter(
      { backend: 'omni', instance: 'default', database: 'codegraph-registry', endpoint: 'localhost:15000' },
      { listRepos },
    ));
    return handler;
  };

  it.each([
    ['symbolspan_uses', { texts: ['x'] }],
    ['symbolspan_explore', { query: 'x', repo: 'some/repo' }],
    ['symbolspan_node', { symbol: 'x', repo: 'some/repo' }],
  ])('%s marks an unreachable registry, without isError', async (tool, args) => {
    const handler = handlerFor(async () => { throw new Error('ECONNREFUSED'); });
    const result = await handler.execute(tool, args);
    expect(result.content[0]!.text).toMatch(/unreachable|Can't reach/);
    expect(result.isError).toBeUndefined();
    expect(isUnanswered(result)).toBe(true);
  });

  it('marks an unknown repo', async () => {
    const result = await handlerFor(async () => []).execute('symbolspan_explore', { query: 'x', repo: 'nope' });
    expect(isUnanswered(result)).toBe(true);
  });

  it('does not mark an answer', async () => {
    const result = await handlerFor(async () => []).execute('symbolspan_list_repos', {});
    expect(isUnanswered(result)).toBe(false);
  });

  it('says so when no repo could be searched', () => {
    const failed = { repoId: 'a/b', files: [], testFiles: 0, unreadFiles: 0, withoutSource: 0, error: 'down' };
    const text = renderUses(['x'], [[failed]]);
    expect(text).toContain('could not be looked up in any repo');
    expect(text).toContain('a/b (down)');
  });
});

describe('command line with the database down', () => {
  let home: string;

  beforeAll(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'symbolspan-down-'));
    const config = path.join(home, '.config', 'symbolspan');
    fs.mkdirSync(config, { recursive: true });
    fs.writeFileSync(path.join(config, 'config.json'), JSON.stringify({
      backend: 'postgres',
      endpoint: 'postgresql://postgres@127.0.0.1:1/postgres?sslmode=disable',
      registryDatabase: 'codegraph-registry',
    }));
  });
  afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

  it.each([
    [['uses', 'x']],
    [['uses', 'x', '--repo', 'some/repo']],
    [['node', 'x', '--repo', 'some/repo']],
    [['explore', 'x', '--repo', 'some/repo', '--no-daemon']],
  ])('%j exits 1 and explains on stderr', (args) => {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home };
    for (const key of Object.keys(env)) if (/^(SPANNERCG|SYMBOLSPAN|XDG)_/.test(key)) delete env[key];
    const run = spawnSync(process.execPath, [BIN, ...args], { cwd: home, env, encoding: 'utf-8' });
    expect(run.stderr).toMatch(/unreachable|Can't reach/);
    expect(run.stdout).toBe('');
    expect(run.status).toBe(1);
  }, 60_000);
});
