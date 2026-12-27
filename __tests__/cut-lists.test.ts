/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * `callers` and `callees` used to report the size of the list they printed as
 * the number found, so 60 callers read as "(20)". A cut list now says so and
 * gives the real total, from the command line and from the agent tools.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CodeGraph } from '../src';
import { ToolHandler } from '../src/mcp/tools';

const BIN = path.resolve(__dirname, '../dist/bin/codegraph.js');
const COUNT = 30;

let dir: string;
let cg: CodeGraph;
let handler: ToolHandler;

function cli(...args: string[]): string {
  const run = spawnSync(process.execPath, [BIN, ...args, '-p', dir], {
    encoding: 'utf-8',
    env: { ...process.env, NO_COLOR: '1', SPANNERCG_NO_DAEMON: '1', SPANNERCG_WASM_RELAUNCHED: '1' },
  });
  expect(run.status).toBe(0);
  return run.stdout + run.stderr;
}

async function tool(name: string, args: Record<string, unknown>): Promise<string> {
  return (await handler.execute(name, args)).content?.[0]?.text ?? '';
}

const listed = (text: string): number => text.split('\n').filter((l) => l.startsWith('- ')).length;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut-lists-'));
  const numbers = Array.from({ length: COUNT }, (_, i) => i);
  // hub() calls 30 functions, and each of them calls leaf(): one file, so
  // nothing but the functions counts as a caller.
  fs.writeFileSync(path.join(dir, 'a.ts'), [
    'export function leaf(): number { return 1; }',
    ...numbers.map((i) => `export function step${i}(): number { return leaf(); }`),
    `export function hub(): void { ${numbers.map((i) => `step${i}();`).join(' ')} }`,
    // Two definitions of one name get a section each.
    'export function twin(): number { return 1; }',
    ...numbers.map((i) => `export function useA${i}(): number { return twin(); }`),
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'b.ts'), 'export function twin(): number { return 2; }\nexport function useB(): number { return twin(); }\n');
  cg = CodeGraph.initSync(dir);
  await cg.indexAll();
  handler = new ToolHandler(cg);
});

afterAll(() => {
  cg?.destroy();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe.each([['callers', 'leaf'], ['callees', 'hub']])('%s', (command, symbol) => {
  it('agent tool gives the total and marks a cut list', async () => {
    const cut = await tool(`symbolspan_${command}`, { symbol });
    expect(cut).toContain(`(${COUNT} found)`);
    expect(cut).toContain(`showing 20 of ${COUNT}`);
    expect(listed(cut)).toBe(20);
  });

  it('agent tool adds no notice to a whole list', async () => {
    const whole = await tool(`symbolspan_${command}`, { symbol, limit: COUNT });
    expect(whole).toContain(`(${COUNT} found)`);
    expect(whole).not.toContain('Incomplete list');
    expect(listed(whole)).toBe(COUNT);
  });

  it('command line gives the total and how to see the rest', () => {
    const cut = cli(command, symbol);
    expect(cut).toContain(`(20 of ${COUNT})`);
    expect(cut).toContain(`--limit ${COUNT}`);
    const whole = cli(command, symbol, '--limit', String(COUNT));
    expect(whole).toContain(`(${COUNT})`);
    expect(whole).not.toContain('Incomplete list');
  });

  it('JSON carries the total', () => {
    const out = JSON.parse(cli(command, symbol, '--json').replace(/^[^{]*/, '').replace(/[^}]*$/, ''));
    expect(out.total).toBe(COUNT);
    expect(out[command]).toHaveLength(20);
  });
});

it('marks only the cut section when a name has several definitions', async () => {
  const out = await tool('symbolspan_callers', { symbol: 'twin' });
  expect(out).toContain('2 distinct definitions');
  expect(out.match(/Incomplete list/g)).toHaveLength(1);
  expect(out).toContain(`showing 20 of ${COUNT}`);
});
