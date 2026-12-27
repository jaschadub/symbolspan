/**
 * Private mode: what is left of a node, an edge and a reference once values are
 * gone, how the setting is read, and that no lookup reads a checkout.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  PRIVATE_NOTE, configuredPrivateLevel, privateEdge, privateNode, privateReference, privateView, publishLevel, stripValues,
} from '../src/private-mode';
import CodeGraph from '../src/index';
import { ToolHandler } from '../src/mcp/tools';
import { makeSourceProvider } from '../src/mcp/source-provider';
import type { Node } from '../src/types';

const node = (over: Partial<Node>): Node => ({
  id: 'n', kind: 'function', name: 'f', qualifiedName: 'f', filePath: 'a.py', language: 'python',
  startLine: 1, endLine: 2, startColumn: 0, endColumn: 0, updatedAt: 0, ...over,
} as Node);

describe('stripValues', () => {
  it.each([
    ['python', '(self, a, b=None, *args, key="s3cret", **kw) -> str', '(self, a, b=…, *args, key=…, **kw) -> str'],
    ['python', '(a: dict[str, int] = {"k": 1, "l": 2}, b=(1, 2)) -> None', '(a: dict[str, int]=…, b=…) -> None'],
    ['python', "(a,  # don't use s3cret\n  b)", '(a,  \n  b)'],
    ['python', "(flavor: 'objects.Flavor')", "(flavor: '…')"],
    ['typescript', '(a: string = "s3cret", cb: (x: number) => void = () => {}): void', '(a: string=…, cb: (x: number) => void=…): void'],
    ['typescript', '(a /* s3cret */, b = `x${"s3cret"}`)', '(a , b=…)'],
    ['typescript', "type Mode = 's3cret' | 'b'", 'type Mode'],
    ['typescript', "(mode: 's3cret' | 42)", "(mode: '…' | …)"],
    ['typescript', '(a = x < 5, b)', '(a=…, b)'],
    ['rust', "fn f<'a>(x: &'a str, y: &'a str) -> &'a str", "fn f<'a>(x: &'a str, y: &'a str) -> &'a str"],
    ['go', '(ctx context.Context, n uint64) error', '(ctx context.Context, n uint64) error'],
    ['cpp', '(const char* p = "s3cret", int n = 5) const', '(const char* p=…, int n=…) const'],
    ['ruby', '(host: "s3cret", port: 8080)', '(host: "…", port: …)'],
    ['elixir', '(a, key \\\\ "s3cret")', '(a, key=…)'],
    ['nix', "{ key ? ''s3cret'' }", "{ key ? '…' }"],
    // Cut off in the middle of a literal.
    ['python', '(a, "s3cre', '(a, …'],
  ])('%s: %s', (language, signature, expected) => {
    expect(stripValues(signature, language)).toBe(expected);
  });
});

describe('privateNode', () => {
  it('drops the value of a constant and keeps the rest', () => {
    const constant = node({ kind: 'constant', name: 'API_KEY', signature: "= 's3cret'", docstring: 'The key.' });
    expect(privateNode(constant, 'on')).toEqual({ ...constant, signature: undefined });
    expect(privateNode(constant, 'no-comments').docstring).toBeUndefined();
    expect(privateNode(constant, 'off')).toBe(constant);
  });

  it('drops a value in any form of its language', () => {
    for (const signature of ['VALUE 5', '#define KEY s3cret', 'KEY: s3cret', 'const KEY = 5']) {
      expect(privateNode(node({ kind: 'constant', name: 'KEY', signature }), 'on').signature).toBeUndefined();
    }
  });

  it('keeps the declared type of a field, which the resolver needs', () => {
    const field = (signature: string) => privateNode(node({ kind: 'field', name: 'repo', signature }), 'on').signature;
    expect(field('Map<String, User> repo')).toBe('Map<String, User> repo');
    expect(field('Repo repo = new Repo("s3cret")')).toBeUndefined();
  });

  it('keeps the module of an import, which is its name', () => {
    const signature = "import { a } from './users'";
    expect(privateNode(node({ kind: 'import', name: './users', language: 'typescript', signature }), 'on').signature).toBe(signature);
  });
});

it('strips edge labels and references that quote code', () => {
  const edge = { source: 'a', target: 'b', kind: 'calls' as const, metadata: { event: 's3cret', registeredAt: 'a.ts:4', refName: 'x', confidence: 1 } };
  expect(privateEdge(edge, 'on').metadata).toEqual({ event: '(hidden)', registeredAt: 'a.ts:4', refName: 'x', confidence: 1 });
});

it.each([
  ['user.name', 'user.name'],
  ['App\\Models\\User', 'App\\Models\\User'],
  ['std::vector<int>', 'std::vector<int>'],
  ['@scope/pkg', '@scope/pkg'],
  ['open("s3cret.pem").read', 'open(…).read'],
  ['load(NAMESPACE, driver).start', 'load(…).start'],
  ['self.clients[s3cret].delete.\n    assert_called', 'self.clients(…).delete.assert_called'],
  ['type("x", (), {"a": {s3cret: 1}})', 'type(…)'],
  ['driver.\\\n   start', 'driver.start'],
  ['# s3cret comment', '…'],
  ['query.\n  # s3cret comment\n  filter', 'query.filter'],
  ['a s3cret b', '…'],
])('keeps only the chain of names of the reference %s', (name, expected) => {
  expect(privateReference(name)).toBe(expected);
});

it('strips what the methods of a graph return', async () => {
  const constant = node({ kind: 'constant', signature: '= 5' });
  const graph = {
    root: '/r',
    async getNode() { return constant; },
    async getSubgraph() { return { nodes: new Map([['n', constant]]), edges: [], roots: ['n'] }; },
    async searchNodes() { return [{ node: constant, score: 1 }]; },
    getRemoteGraphOps() { return { async related() { return [constant]; } }; },
  };
  const view = privateView(graph, 'on');
  expect((await view.getNode()).signature).toBeUndefined();
  expect((await view.getSubgraph()).nodes.get('n')!.signature).toBeUndefined();
  expect((await view.searchNodes())[0]).toMatchObject({ score: 1, node: { signature: undefined } });
  expect((await view.getRemoteGraphOps().related())[0]!.signature).toBeUndefined();
  expect(view.root).toBe('/r');
  expect(privateView(graph, 'off')).toBe(graph);
});

describe('the setting', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-private-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
  const config = (text: string) => fs.writeFileSync(path.join(dir, 'symbolspan.json'), text);

  it('comes from the environment, then symbolspan.json', () => {
    expect(configuredPrivateLevel(dir, {})).toBeUndefined();
    config('{"privateMode": true}');
    expect(configuredPrivateLevel(dir, {})).toBe('on');
    config('{"privateMode": "no-comments"}');
    expect(configuredPrivateLevel(dir, {})).toBe('no-comments');
    expect(configuredPrivateLevel(dir, { SPANNERCG_PRIVATE_MODE: '0' })).toBe('off');
  });

  it('refuses a value it does not know instead of publishing code', () => {
    config('{"privateMode": "yes"}');
    expect(() => configuredPrivateLevel(dir, {})).toThrow(/privateMode/);
    config('{"privateMode": true,}');
    expect(() => configuredPrivateLevel(dir, {})).toThrow(/not valid JSON/);
    expect(() => configuredPrivateLevel(dir, { SPANNERCG_PRIVATE_MODE: 'maybe' })).toThrow(/SYMBOLSPAN_PRIVATE_MODE/);
  });

  it('stays on for a machine that does not set it', () => {
    expect(publishLevel(undefined, 'on')).toBe('on');
    expect(publishLevel('off', 'on')).toBe('off');
  });

  it('gives no file body, checked out or stored', async () => {
    fs.writeFileSync(path.join(dir, 'a.ts'), 's3cret');
    const src = makeSourceProvider({
      projectRoot: dir,
      getFile: async () => null,
      getStoredContents: async (paths) => new Map(paths.map((p) => [p, 's3cret'])),
      isPrivate: async () => true,
    });
    await src.prefetch(['a.ts', 'gone.ts']);
    expect(await src.text('a.ts')).toBeNull();
    expect(await src.text('gone.ts')).toBeNull();
  });
});

describe('lookups in a local index', () => {
  let dir: string;
  let cg: CodeGraph;
  const source = [
    'const API_KEY = "VALUE_a";',
    '',
    '/** COMMENT_a */',
    'export function connect(host: string, key = "VALUE_b"): string {',
    '  return "BODY_a" + host + key;',
    '}',
    '',
    'export class Client {',
    '  retries = 77123;',
    '  open(): string { return connect("BODY_b", API_KEY); }',
    '}',
    '',
  ].join('\n');

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-private-local-'));
    fs.writeFileSync(path.join(dir, 'client.ts'), source);
    cg = await CodeGraph.init(dir, { index: true });
  });
  afterEach(() => {
    cg.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const lookups: Array<[string, Record<string, unknown>]> = [
    ['symbolspan_explore', { query: 'connect Client open API_KEY' }],
    ['symbolspan_node', { symbol: 'connect', includeCode: true }],
    ['symbolspan_node', { symbol: 'API_KEY', includeCode: true }],
    ['symbolspan_node', { symbol: 'Client', includeCode: true }],
    ['symbolspan_node', { file: 'client.ts' }],
    ['symbolspan_search', { query: 'API_KEY' }],
    ['symbolspan_search', { query: 'connect' }],
    ['symbolspan_callers', { symbol: 'connect' }],
    ['symbolspan_callees', { symbol: 'open' }],
    ['symbolspan_impact', { symbol: 'connect' }],
    ['symbolspan_files', {}],
  ];
  const answers = async (): Promise<string> => {
    const handler = new ToolHandler(cg);
    const out: string[] = [];
    for (const [tool, args] of lookups) {
      const result = await handler.execute(tool, args);
      expect(result.isError, `${tool}: ${result.content[0]?.text}`).toBeFalsy();
      out.push(result.content[0]!.text);
    }
    return out.join('\n');
  };

  it('show code without the setting', async () => {
    const text = await answers();
    for (const marker of ['BODY_a', 'BODY_b', 'VALUE_a', 'VALUE_b', '77123']) expect(text).toContain(marker);
  });

  it('show no body, value or default with it, and still name the symbols', async () => {
    fs.writeFileSync(path.join(dir, 'symbolspan.json'), '{"privateMode": true}');
    const text = await answers();
    expect(text).not.toMatch(/BODY_|VALUE_|77123/);
    expect(text).toContain('(host: string, key=…): string');
    expect(text).toContain(PRIVATE_NOTE);
    expect(text).not.toMatch(/\bRead (it )?(directly|`)/);
  });

  it('show no comment with "no-comments"', async () => {
    fs.writeFileSync(path.join(dir, 'symbolspan.json'), '{"privateMode": "no-comments"}');
    expect(await answers()).not.toMatch(/BODY_|VALUE_|COMMENT_|77123/);
  });

  it('fail when the setting is not understood', async () => {
    fs.writeFileSync(path.join(dir, 'symbolspan.json'), '{"privateMode": "yes"}');
    const result = await new ToolHandler(cg).execute('symbolspan_node', { symbol: 'connect', includeCode: true });
    expect(result.content[0]!.text).not.toMatch(/BODY_|VALUE_/);
    expect(result.content[0]!.text).toMatch(/privateMode/);
  });
});
