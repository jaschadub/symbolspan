import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { adoptEnvNames, publicEnvName } from '../src/env-names';

const CLI = path.resolve(__dirname, '../dist/bin/codegraph.js');
const LIB = path.resolve(__dirname, '../dist/index.js');

describe('SYMBOLSPAN_* environment variables', () => {
  it('are read under the old name', () => {
    const env: NodeJS.ProcessEnv = { SYMBOLSPAN_SEARCH_MODEL: '/m', PATH: '/bin' };
    adoptEnvNames(env);
    expect(env).toEqual({ SPANNERCG_SEARCH_MODEL: '/m', PATH: '/bin' });
  });

  it('leave the old names working, and win if both are set', () => {
    const env: NodeJS.ProcessEnv = {
      SPANNERCG_NO_DAEMON: '1',
      SPANNERCG_PLAIN_LANGUAGE: '1',
      SYMBOLSPAN_PLAIN_LANGUAGE: '0',
    };
    adoptEnvNames(env);
    expect(env).toEqual({ SPANNERCG_NO_DAEMON: '1', SPANNERCG_PLAIN_LANGUAGE: '0' });
  });

  it('do not undo a value that a parent process changed for its child', () => {
    const parent: NodeJS.ProcessEnv = { SYMBOLSPAN_SPLIT_EVERY: '500' };
    adoptEnvNames(parent);
    const child: NodeJS.ProcessEnv = { ...parent, SPANNERCG_SPLIT_EVERY: '0' };
    adoptEnvNames(child);
    expect(child.SPANNERCG_SPLIT_EVERY).toBe('0');
  });

  it('are the names shown to users', () => {
    expect(publicEnvName('SPANNERCG_YUGABYTE_PASSWORD')).toBe('SYMBOLSPAN_YUGABYTE_PASSWORD');
    expect(publicEnvName('PGPASSWORD')).toBe('PGPASSWORD');
  });

  // SPANNERCG_DIR is read while the modules load, so this also checks the import order.
  describe.each(['SYMBOLSPAN_DIR', 'SPANNERCG_DIR'])('%s in a new process', (name) => {
    const env = (): NodeJS.ProcessEnv => {
      const e: NodeJS.ProcessEnv = { ...process.env, [name]: '.renamed' };
      return e;
    };

    it('reaches the library', () => {
      const out = execFileSync(process.execPath, ['-p', `require(${JSON.stringify(LIB)}).SPANNERCG_DIR`], {
        encoding: 'utf8',
        env: env(),
      });
      expect(out.trim()).toBe('.renamed');
    });

    it('reaches the command', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'symbolspan-env-'));
      try {
        fs.writeFileSync(path.join(dir, 'a.ts'), 'export function hello() { return 1; }\n');
        execFileSync(process.execPath, [CLI, 'index', dir], { env: env(), stdio: 'pipe' });
        expect(fs.existsSync(path.join(dir, '.renamed'))).toBe(true);
        expect(fs.existsSync(path.join(dir, '.symbolspan'))).toBe(false);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});
