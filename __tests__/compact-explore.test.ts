/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import CodeGraph from '../src/index';
import { ToolHandler } from '../src/mcp/tools';
import { mergeRanges } from '../src/mcp/compact-explore';

describe('symbolspan_explore, compact rendering', () => {
  let dir: string;
  let cg: CodeGraph;
  let handler: ToolHandler;
  const explore = async (query: string) =>
    (await handler.execute('symbolspan_explore', { query })).content[0]!.text;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compact-explore-'));
    const write = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), text);
    };
    write('src/order.ts', [
      "import { writeLedger } from './ledger';",
      'export function submitOrder(id: string) {',
      ...Array.from({ length: 150 }, (_, i) => `  const filler${i} = id + ${i};`),
      '  return writeLedger(id);',
      '}',
      'export function unrelatedHelper() { return "UNRELATED_BODY"; }',
      '',
    ].join('\n'));
    write('src/ledger.ts', 'export function writeLedger(id: string) {\n  return "LEDGER_BODY" + id;\n}\n');
    write('src/refund.ts', "import { writeLedger } from './ledger';\nexport function refundOrder(id: string) {\n  return writeLedger(id);\n}\n");
    write('src/ledger.test.ts', "import { writeLedger } from './ledger';\nexport function checkLedger() {\n  return writeLedger('TEST_BODY');\n}\n");
    cg = CodeGraph.initSync(dir, { config: { include: ['**/*.ts'], exclude: [] } });
    await cg.indexAll();
    handler = new ToolHandler(cg);
  });

  afterAll(() => {
    cg?.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('shows the body of a named symbol and where it is used, by function and line', async () => {
    const text = await explore('writeLedger');
    expect(text).toContain('LEDGER_BODY');
    const usedBy = text.split('\n').find((l) => l.startsWith('- writeLedger ('))!;
    expect(usedBy).toContain('src/order.ts submitOrder:153');
    expect(usedBy).toContain('src/refund.ts refundOrder:3');
    expect(usedBy).toContain('1 in tests');
  });

  it('cuts a long body to its signature and the relevant call, and says so', async () => {
    const text = await explore('submitOrder writeLedger');
    expect(text).toContain('2\texport function submitOrder(id: string) {');
    expect(text).toContain('153\t  return writeLedger(id);');
    expect(text).not.toContain('const filler70 ');
    expect(text).toContain('\n...\n');
    expect(text).toContain('marks lines left out');
  });

  it('leaves out test bodies unless the query asks for tests', async () => {
    expect(await explore('writeLedger')).not.toContain('TEST_BODY');
    expect(await explore('checkLedger test')).toContain('TEST_BODY');
  });

  it('is smaller than the full rendering, which stays available', async () => {
    const compact = await explore('submitOrder writeLedger');
    process.env.SPANNERCG_EXPLORE_DETAIL = 'full';
    try {
      const full = await explore('submitOrder writeLedger');
      expect(full).toContain('**Source Code**');
      expect(compact.length).toBeLessThan(full.length / 2);
    } finally {
      delete process.env.SPANNERCG_EXPLORE_DETAIL;
    }
  });
});

describe('mergeRanges', () => {
  it('joins ranges within the gap and keeps the others apart', () => {
    expect(mergeRanges([{ start: 20, end: 25 }, { start: 1, end: 5 }, { start: 8, end: 10 }], 2))
      .toEqual([{ start: 1, end: 10 }, { start: 20, end: 25 }]);
  });
});
