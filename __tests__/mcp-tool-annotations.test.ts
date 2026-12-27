/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Read-only MCP ToolAnnotations on every symbolspan tool (issue #1018).
 *
 * Every symbolspan tool is query-only — it reads the pre-built index and never
 * mutates the workspace. Clients gate on this: Cursor's Ask mode refuses any MCP
 * tool that doesn't advertise `readOnlyHint: true`, so without annotations the
 * symbolspan tools were blocked there even though they only read.
 *
 * These tests pin that the read-only contract is present on the master tool
 * array AND survives every transform that builds a `tools/list` response — the
 * static proxy surface (`getStaticTools`), the live surface (`getTools`, which
 * rewrites symbolspan_explore's description via spread), and the no-default-
 * project surface (`withRequiredProjectPath`, which clones the schema). A drop in
 * any of those would silently re-block the tools in Ask mode.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { clearAttachCaches } from '../src/db/attach-resolver';
import { ToolHandler, getStaticTools, tools, type ToolDefinition } from '../src/mcp/tools';
import { CodeGraph } from '../src';

const ENV = 'SPANNERCG_MCP_TOOLS';
const ALL_TOOLS = tools.map((t) => t.name).join(',');

/** Assert a single tool advertises the full read-only contract from #1018. */
function expectReadOnly(tool: ToolDefinition): void {
  expect(tool.annotations, `${tool.name} is missing annotations`).toBeDefined();
  // The hint Cursor Ask mode (and other clients) gate on.
  expect(tool.annotations!.readOnlyHint).toBe(true);
  // The exact triplet the issue asks for, plus the honest closed-world hint.
  expect(tool.annotations!.destructiveHint).toBe(false);
  expect(tool.annotations!.idempotentHint).toBe(true);
  expect(tool.annotations!.openWorldHint).toBe(false);
}

describe('Read-only annotations on the symbolspan MCP tools (#1018)', () => {
  const original = process.env[ENV];
  afterEach(() => {
    if (original === undefined) delete process.env[ENV];
    else process.env[ENV] = original;
  });

  it('every tool in the master array is annotated read-only', () => {
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) expectReadOnly(tool);
  });

  it('the static proxy surface carries annotations on every exposed tool', async () => {
    // getStaticTools() answers tools/list before any project opens (proxy path).
    process.env[ENV] = ALL_TOOLS;
    const got = getStaticTools();
    expect(got.map((t) => t.name).sort()).toEqual(tools.map((t) => t.name).sort());
    for (const tool of got) expectReadOnly(tool);
  });

  it('the static proxy surface offers the instance tools only on a connected machine', () => {
    // Inside an onboarded repo the proxy's answer is the only one the agent gets.
    delete process.env[ENV];
    const names = () => getStaticTools().map((t) => t.name).sort();
    const backend = process.env.SPANNERCG_SPANNER_BACKEND;
    try {
      delete process.env.SPANNERCG_SPANNER_BACKEND;
      clearAttachCaches();
      expect(names()).toEqual(['symbolspan_explore']);
      process.env.SPANNERCG_SPANNER_BACKEND = 'yugabyte';
      clearAttachCaches();
      expect(names()).toEqual(['symbolspan_explore', 'symbolspan_list_repos', 'symbolspan_uses']);
    } finally {
      if (backend === undefined) delete process.env.SPANNERCG_SPANNER_BACKEND;
      else process.env.SPANNERCG_SPANNER_BACKEND = backend;
      clearAttachCaches();
    }
  });

  it('the no-default-project surface keeps annotations through the schema clone', async () => {
    // withRequiredProjectPath (null cg) clones each tool's inputSchema — the
    // top-level annotations field must ride along on the spread.
    process.env[ENV] = ALL_TOOLS;
    const got = await new ToolHandler(null).getTools();
    expect(got.length).toBe(tools.length);
    for (const tool of got) {
      expectReadOnly(tool);
      // Sanity: this IS the clone path (projectPath got marked required).
      // symbolspan_list_repos and symbolspan_uses are instance-level and take no
      // projectPath, so they are exempt from the required-projectPath marking (E3).
      if (tool.name === 'symbolspan_list_repos' || tool.name === 'symbolspan_uses') continue;
      expect(tool.inputSchema.required ?? []).toContain('projectPath');
    }
  });
});

describe('Live tool surface keeps annotations with a project open (#1018)', () => {
  let tempDir: string;
  let cg: CodeGraph;
  const original = process.env[ENV];

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codegraph-annot-'));
    fs.writeFileSync(
      path.join(tempDir, 'pay.ts'),
      'export function processPayment(amount: number): boolean { return amount > 0; }\n'
    );
    cg = await CodeGraph.init(tempDir, { index: true });
  });

  afterEach(() => {
    cg.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (original === undefined) delete process.env[ENV];
    else process.env[ENV] = original;
  });

  it('getTools() keeps annotations, incl. symbolspan_explore whose description is rebuilt', async () => {
    process.env[ENV] = ALL_TOOLS;
    const got = await new ToolHandler(cg).getTools();
    expect(got.length).toBeGreaterThan(0);
    for (const tool of got) expectReadOnly(tool);

    // explore's description is regenerated with a per-repo budget suffix via
    // object spread; the annotation must survive that rewrite.
    const explore = got.find((t) => t.name === 'symbolspan_explore');
    expect(explore).toBeDefined();
    expect(explore!.description).toMatch(/Budget: make at most/);
    expectReadOnly(explore!);
  });
});
