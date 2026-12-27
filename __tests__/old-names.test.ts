/**
 * Setups from before the rename to Symbolspan keep working: old files stay in
 * use, old tool names are understood, and installers replace old entries.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodeGraph } from '../src';
import { getCodeGraphDir, isCodeGraphDataDir, isInitialized } from '../src/directory';
import { databaseFile, homeStateDir, lockFile, machineConfigDir, projectConfigFile } from '../src/file-names';
import { readCommittedRepoId } from '../src/db/attach-resolver';
import { writeRepoId } from '../src/db/spanner-config';
import { ToolHandler, currentToolName, getStaticTools } from '../src/mcp/tools';
import { getTarget } from '../src/installer/targets/registry';
import { installGitSyncHook, isSyncHookInstalled, removeGitSyncHook } from '../src/sync/git-hooks';
import { execFileSync } from 'child_process';

describe('names from before the rename', () => {
  let dir: string;
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, tools: process.env.SPANNERCG_MCP_TOOLS };
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  const read = (file: string) => fs.readFileSync(path.join(dir, file), 'utf8');

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'symbolspan-old-names-'));
    process.env.HOME = process.env.USERPROFILE = dir;
  });
  afterEach(() => {
    for (const [name, value] of [['HOME', saved.HOME], ['USERPROFILE', saved.USERPROFILE], ['SPANNERCG_MCP_TOOLS', saved.tools]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('uses new names where nothing exists yet', () => {
    expect(path.basename(getCodeGraphDir(dir))).toBe('.symbolspan');
    expect(path.basename(projectConfigFile(dir))).toBe('symbolspan.json');
    expect(path.basename(homeStateDir())).toBe('.symbolspan');
    expect(path.basename(machineConfigDir(dir))).toBe('symbolspan');
  });

  it('keeps old files in use, and prefers the new ones once they exist', () => {
    write('.spannercg/spannercg.db', '');
    write('spannercg.json', '{}');
    write('spannercg/config.json', '{}');
    expect(path.basename(getCodeGraphDir(dir))).toBe('.spannercg');
    expect(path.basename(projectConfigFile(dir))).toBe('spannercg.json');
    expect(path.basename(machineConfigDir(dir))).toBe('spannercg');
    expect(isInitialized(dir)).toBe(true);
    // The lock must be the one that an older version takes on the same index.
    expect(path.basename(databaseFile(getCodeGraphDir(dir)))).toBe('spannercg.db');
    expect(path.basename(lockFile(getCodeGraphDir(dir)))).toBe('spannercg.lock');

    write('.symbolspan/symbolspan.db', '');
    write('symbolspan.json', '{}');
    write('symbolspan/config.json', '{}');
    expect(path.basename(getCodeGraphDir(dir))).toBe('.symbolspan');
    expect(path.basename(projectConfigFile(dir))).toBe('symbolspan.json');
    expect(path.basename(machineConfigDir(dir))).toBe('symbolspan');
  });

  it('writes to an existing old config file instead of adding a second one', () => {
    write('spannercg.json', '{"exclude": ["vendor/"]}');
    writeRepoId(dir, 'acme/api');
    expect(JSON.parse(read('spannercg.json'))).toEqual({ exclude: ['vendor/'], repoId: 'acme/api' });
    expect(fs.existsSync(path.join(dir, 'symbolspan.json'))).toBe(false);
    expect(readCommittedRepoId(dir)).toBe('acme/api');
  });

  it('never indexes either data folder', () => {
    for (const name of ['.symbolspan', '.symbolspan-win', '.spannercg', '.spannercg-win']) {
      expect(isCodeGraphDataDir(name)).toBe(true);
    }
  });

  it('answers calls by the old tool names', async () => {
    write('project/a.ts', 'export function hello() { return 1; }\n');
    const cg = await CodeGraph.init(path.join(dir, 'project'));
    try {
      await cg.indexAll();
      const result = await new ToolHandler(cg).execute('spannercg_explore', { query: 'hello' });
      expect(result.isError).toBeFalsy();
      expect(result.content[0]!.text).toContain('hello');
    } finally {
      cg.close();
    }
    expect(currentToolName('spannercg_uses')).toBe('symbolspan_uses');
    process.env.SPANNERCG_MCP_TOOLS = 'spannercg_node';
    expect(getStaticTools().map((t) => t.name)).toEqual(['symbolspan_node']);
  });

  it('replaces the old server, instructions and permission rules', () => {
    write('.claude.json', '{"mcpServers": {"spannercg": {"command": "spannercg"}, "other": {"command": "x"}}}');
    write('.claude/settings.json', JSON.stringify({ permissions: {
      allow: ['mcp__spannercg__*', 'Bash(ls)'], deny: ['mcp__spannercg__spannercg_files'],
    } }));
    write('.claude/CLAUDE.md', 'Mine.\n\n<!-- SPANNERCG_START -->\nold text\n<!-- SPANNERCG_END -->\n\nAlso mine.\n');
    getTarget('claude')!.install('global', { autoAllow: false });
    expect(Object.keys(JSON.parse(read('.claude.json')).mcpServers).sort()).toEqual(['other', 'symbolspan']);
    expect(JSON.parse(read('.claude/settings.json')).permissions).toEqual({
      allow: ['mcp__symbolspan__*', 'Bash(ls)'], deny: ['mcp__symbolspan__symbolspan_files'],
    });
    const text = read('.claude/CLAUDE.md');
    expect(text).toMatch(/^Mine\.\n\n<!-- SYMBOLSPAN_START -->[\s\S]*<!-- SYMBOLSPAN_END -->\n\nAlso mine\.\n$/);
    expect(text).not.toContain('old text');
  });

  it('keeps the settings under the old Codex table', () => {
    write('.codex/config.toml', '[mcp_servers.spannercg]\ncommand = "spannercg"\n\n[mcp_servers.spannercg.env]\nA = "1"\n');
    getTarget('codex')!.install('global', { autoAllow: false });
    const toml = read('.codex/config.toml');
    expect(toml).toContain('[mcp_servers.symbolspan]\ncommand = "symbolspan"');
    expect(toml).toContain('[mcp_servers.symbolspan.env]\nA = "1"');
    expect(toml).not.toContain('spannercg');
  });

  it.each(['claude', 'codex', 'cursor', 'gemini', 'hermes', 'opencode', 'kiro', 'pi'] as const)(
    '%s: leaves one server entry after an upgrade, and none after uninstall', (id) => {
      const target = getTarget(id)!;
      const env = process.env.XDG_CONFIG_HOME;
      process.env.XDG_CONFIG_HOME = path.join(dir, '.config');
      try {
        target.install('global', { autoAllow: true });
        const file = target.detect('global').configPath!;
        const current = fs.readFileSync(file, 'utf8');
        fs.writeFileSync(file, current.replaceAll('symbolspan', 'spannercg'));
        expect(target.detect('global').alreadyConfigured).toBe(true);
        target.install('global', { autoAllow: true });
        const upgraded = fs.readFileSync(file, 'utf8');
        expect(upgraded).toContain('symbolspan');
        expect(upgraded).not.toContain('spannercg');
        fs.writeFileSync(file, current.replaceAll('symbolspan', 'spannercg'));
        target.uninstall('global');
        expect(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').not.toContain('spannercg');
      } finally {
        if (env === undefined) delete process.env.XDG_CONFIG_HOME;
        else process.env.XDG_CONFIG_HOME = env;
      }
    });

  it('recognizes and replaces an old git hook', () => {
    execFileSync('git', ['init', '-q', dir]);
    write('.git/hooks/post-commit', '#!/bin/sh\necho mine\n\n# >>> spannercg sync hook >>>\nspannercg sync\n# <<< spannercg sync hook <<<\n');
    expect(isSyncHookInstalled(dir)).toBe(true);
    installGitSyncHook(dir, ['post-commit']);
    expect(read('.git/hooks/post-commit')).not.toContain('spannercg');
    expect(read('.git/hooks/post-commit')).toContain('echo mine');
    removeGitSyncHook(dir, ['post-commit']);
    expect(read('.git/hooks/post-commit')).toBe('#!/bin/sh\necho mine\n');
  });
});
