/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * agent-guide.md is handed to agents on its own, so nothing else notices when it
 * goes stale. This compares it with the version, the served tools and the CLI.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { getStaticTools, type ToolDefinition } from '../src/mcp/tools';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const guide = read('agent-guide.md');
const pkg = JSON.parse(read('package.json'));

/** Tool name to the description cell of its row in the "Three tools" table. */
const rows = new Map(
  [...guide.matchAll(/^\| `(symbolspan_\w+)` \| (.*) \|$/gm)].map((m) => [m[1], m[2]]),
);

describe('agent-guide.md', () => {
  const saved = { ...process.env };
  let served: ToolDefinition[];

  beforeAll(() => {
    // The tools an agent sees by default on a connected machine. No network.
    delete process.env.SPANNERCG_MCP_TOOLS;
    process.env.SPANNERCG_SPANNER_BACKEND = 'postgres';
    process.env.SPANNERCG_SPANNER_ENDPOINT = 'localhost:5432';
    served = getStaticTools();
  });

  afterAll(() => {
    for (const key of ['SPANNERCG_MCP_TOOLS', 'SPANNERCG_SPANNER_BACKEND', 'SPANNERCG_SPANNER_ENDPOINT']) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it('names the version in package.json everywhere', () => {
    expect(guide).toContain(`This guide covers Symbolspan ${pkg.version}.`);
    const pins = [...guide.matchAll(/symbolspan@([\w.-]+)/g)].map((m) => m[1]);
    expect(pins.length).toBeGreaterThan(0);
    expect([...new Set(pins)]).toEqual([pkg.version]);
  });

  it('lists exactly the tools a connected server offers', () => {
    const names = served.map((t) => t.name).sort();
    expect(names).toContain('symbolspan_uses');
    expect([...rows.keys()].sort()).toEqual(names);
    const mentioned = new Set(guide.match(/symbolspan_\w+/g));
    expect([...mentioned].sort()).toEqual(names);
  });

  it('names only parameters the tools have', () => {
    for (const tool of served) {
      const params = [...rows.get(tool.name)!.matchAll(/`(\w+)`/g)].map((m) => m[1]);
      for (const param of params) {
        expect(Object.keys(tool.inputSchema.properties), `${tool.name}: ${param}`).toContain(param);
      }
      for (const param of tool.inputSchema.required ?? []) {
        expect(params, `${tool.name} needs ${param}`).toContain(param);
      }
    }
  });

  it('uses commands and flags the CLI has', () => {
    const cli = read('src/bin/codegraph.ts');
    const used = [...guide.matchAll(/symbolspan(?:@[\d.]+)? ([a-z][a-z-]*)(?= |`)/g)].map((m) => m[1]);
    expect(used).toEqual(expect.arrayContaining(['setup', 'connect', 'serve', 'explore']));
    for (const command of [...used, 'uses', 'repos', 'drop-repo']) {
      expect(cli, `command ${command}`).toMatch(new RegExp(`\\.command\\('${command}[ ']`));
    }
    for (const [, flag] of guide.matchAll(/ (--[a-z-]+)/g)) {
      if (flag === '--version') continue;
      expect(cli, `flag ${flag}`).toMatch(new RegExp(`\\.option\\('(-\\w, )?${flag}[ ']`));
    }
  });

  it('links only to files and headings that exist', () => {
    const links = [...guide.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(5);
    for (const link of links) {
      const [file, anchor] = link.split('#');
      const text = file ? read(file) : guide;
      if (!anchor) continue;
      const slugs = [...text.matchAll(/^#+ (.+)$/gm)].map((m) =>
        m[1].toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-'));
      expect(slugs, link).toContain(anchor);
    }
  });

  it('stays about one page', () => {
    expect(guide.split(/\s+/).length).toBeLessThan(900);
  });
});
