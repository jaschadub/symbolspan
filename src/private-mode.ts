/**
 * Private mode: lookups give a repo's structure (names, signatures without
 * values, locations, links) and never its code.
 *
 * It works in two places. The push strips every row before it leaves the
 * machine, so the shared database never holds the values. The readers return no
 * file bodies, also for a repo that is checked out next to them.
 */
import * as fs from 'fs';
import * as path from 'path';
import { PROJECT_CONFIG_FILENAME } from './project-config';
import type { Edge, Node } from './types';

/** `off`, `on` (no code, no values) or `no-comments` (no descriptions either). */
export type PrivateLevel = 'off' | 'on' | 'no-comments';

/** Metadata key of the graph, local and shared, that records the level. */
export const PRIVATE_MODE_KEY = 'private_mode';

export const PRIVATE_NOTE =
  '> Private mode is on for this repo: function bodies and values are left out on purpose. ' +
  'Work from the names, signatures and links here, and do not open the files to get around it.';

function parseLevel(value: unknown): PrivateLevel | undefined {
  if (value === true || value === '1' || value === 'true' || value === 'on') return 'on';
  if (value === false || value === '0' || value === 'false' || value === 'off') return 'off';
  if (value === 'no-comments') return 'no-comments';
  return undefined;
}

/**
 * The level asked for by `SPANNERCG_PRIVATE_MODE` or, without it, by
 * `privateMode` in spannercg.json. Undefined when neither is set. Throws on a
 * value it does not know or a config it cannot parse, because guessing "off"
 * would publish code that the owner meant to keep back.
 */
export function configuredPrivateLevel(
  projectRoot: string | null,
  env: NodeJS.ProcessEnv = process.env
): PrivateLevel | undefined {
  const known = 'use true, false or "no-comments"';
  const fromEnv = env.SPANNERCG_PRIVATE_MODE?.trim().toLowerCase();
  if (fromEnv) {
    const level = parseLevel(fromEnv);
    if (!level) throw new Error(`SYMBOLSPAN_PRIVATE_MODE is "${fromEnv}": ${known}.`);
    return level;
  }
  if (!projectRoot) return undefined;
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(projectRoot, PROJECT_CONFIG_FILENAME), 'utf-8');
  } catch {
    return undefined;
  }
  let value: unknown;
  try {
    value = (JSON.parse(raw) as { privateMode?: unknown } | null)?.privateMode;
  } catch {
    if (!raw.includes('privateMode')) return undefined;
    throw new Error(`${PROJECT_CONFIG_FILENAME} sets privateMode but is not valid JSON.`);
  }
  if (value === undefined) return undefined;
  const level = parseLevel(value);
  if (!level) throw new Error(`privateMode in ${PROJECT_CONFIG_FILENAME} is ${JSON.stringify(value)}: ${known}.`);
  return level;
}

/** The level recorded in a graph's metadata. */
export function recordedPrivateLevel(value: string | null | undefined): PrivateLevel {
  return parseLevel(value) ?? 'off';
}

export function stricterLevel(a: PrivateLevel, b: PrivateLevel): PrivateLevel {
  const order: PrivateLevel[] = ['off', 'on', 'no-comments'];
  return order.indexOf(a) >= order.indexOf(b) ? a : b;
}

/** The level to publish with. A graph that is private stays private until the
 *  setting says `false`: a machine without the setting must not undo it. */
export function publishLevel(configured: PrivateLevel | undefined, recorded: PrivateLevel): PrivateLevel {
  return configured ?? recorded;
}

const HIDDEN = '…';
const OPEN = '([{<';
const CLOSE = ')]}>';
/** Languages in which `'` quotes one character, and otherwise is part of a name
 *  or a lifetime. */
const CHAR_QUOTE_LANGUAGES = new Set(['rust', 'ocaml', 'haskell', 'scala', 'fsharp']);
const HASH_COMMENT_LANGUAGES = new Set([
  'python', 'ruby', 'r', 'perl', 'shell', 'bash', 'elixir', 'nix', 'terraform', 'yaml', 'php', 'julia',
]);
const DASH_COMMENT_LANGUAGES = new Set(['lua', 'luau', 'sql', 'haskell', 'ada']);

/** Drop comments, and the text of string literals that `keep` does not allow.
 *  A literal without an end was cut off or misread, so the rest goes with it. */
function blankText(text: string, language: string, keep: (literal: string) => boolean): string {
  let out = '';
  for (let i = 0; i < text.length;) {
    const c = text[i]!;
    const two = text.slice(i, i + 2);
    if (two === '/*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) return out;
      i = end + 2;
      continue;
    }
    const lineComment =
      (two === '//' && language !== 'python' && language !== 'nix') ||
      (c === '#' && HASH_COMMENT_LANGUAGES.has(language) && two !== '#{' && two !== '#[') ||
      (two === '--' && DASH_COMMENT_LANGUAGES.has(language)) ||
      (c === "'" && language === 'vbnet');
    if (lineComment) {
      const end = text.indexOf('\n', i);
      if (end === -1) return out;
      i = end;
      continue;
    }
    if (c === "'" && CHAR_QUOTE_LANGUAGES.has(language) && !/^'(\\.[^']*|[^'\\])'/.test(text.slice(i))) {
      out += c;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const quote = language === 'nix' && two === "''" ? two
        : c !== '`' && text.startsWith(c.repeat(3), i) ? c.repeat(3)
        : c;
      let end = i + quote.length;
      while (end < text.length && !text.startsWith(quote, end)) end += text[end] === '\\' ? 2 : 1;
      if (end >= text.length) return `${out}${HIDDEN}`;
      const literal = text.slice(i + quote.length, end);
      out += `${c}${keep(literal) ? literal : HIDDEN}${c}`;
      i = end + quote.length;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Length of the assignment operator at `i`, or 0 for `==`, `=>`, `<=`, `!=`. */
function assignmentAt(text: string, i: number): number {
  if (text.startsWith(':=', i)) return 2;
  if (text.startsWith('\\\\', i)) return 2; // Elixir default
  if (text[i] !== '=' || text[i + 1] === '=' || text[i + 1] === '>') return 0;
  return /[=<>!]/.test(text[i - 1] ?? '') ? 0 : 1;
}

/** Drop what is assigned: a default inside brackets up to the next parameter,
 *  a value outside brackets up to the end. */
function dropAssigned(text: string): string {
  let out = '';
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const op = assignmentAt(text, i);
    if (op > 0) {
      if (depth === 0) return out.trimEnd();
      out = `${out.trimEnd()}=${HIDDEN}`;
      let inner = 0;
      for (i += op; i < text.length; i++) {
        const d = text[i]!;
        // `<` and `>` in a value are comparisons as often as brackets.
        if ('([{'.includes(d)) inner++;
        else if (')]}'.includes(d)) { if (inner === 0) break; inner--; }
        else if ((d === ',' || d === ';') && inner === 0) break;
      }
      i--;
      continue;
    }
    if (OPEN.includes(c)) depth++;
    else if (CLOSE.includes(c) && !(c === '>' && /[-=]/.test(text[i - 1] ?? ''))) depth = Math.max(0, depth - 1);
    out += c;
  }
  return out;
}

const blankNumbers = (text: string): string => text.replace(/(?<![\p{L}\p{N}_.…])\d[\w.]*/gu, HIDDEN);

/** A signature, reference or type without comments, values or literals. */
export function stripValues(text: string, language: string, names: readonly string[] = []): string | undefined {
  const keep = (literal: string): boolean => literal.length > 0 && names.some((n) => n === literal);
  // Blank literals first, so that a bracket or `=` inside one is not read as code.
  const stripped = blankNumbers(dropAssigned(blankText(text, language, keep))).trim();
  return stripped || undefined;
}

/** Kinds whose signature is about parameters or a module, not a value. */
const DECLARATION_KINDS = new Set<Node['kind']>([
  'function', 'method', 'class', 'struct', 'interface', 'trait', 'protocol', 'enum', 'type_alias', 'namespace', 'module',
  'import', 'component', 'route', 'parameter',
]);

export function privateNode(node: Node, level: PrivateLevel): Node {
  if (level === 'off') return node;
  const strip = (text: string): string | undefined => stripValues(text, node.language, [node.name]);
  const strips = (list: string[] | undefined): string[] | undefined => list?.flatMap((t) => strip(t) ?? []);
  // Any other signature can be a value in the language's own form ("= 5",
  // "VALUE 5"), so it goes. The resolver needs "<Type> <field>", which is none.
  const typedField = (node.kind === 'field' || node.kind === 'property') &&
    /^[\w.$<>[\]?,&* ]+ [\w$]+$/.test(node.signature ?? '') && node.signature!.endsWith(` ${node.name}`);
  const signature = node.signature !== undefined && (typedField || DECLARATION_KINDS.has(node.kind))
    ? strip(node.signature)
    : undefined;
  return {
    ...node,
    signature,
    docstring: level === 'no-comments' ? undefined : node.docstring,
    returnType: node.returnType === undefined ? undefined : strip(node.returnType),
    decorators: strips(node.decorators),
    typeParameters: strips(node.typeParameters),
  };
}

/** Edge labels can quote code: an event name, or the expression of a call. */
export function privateEdge(edge: Edge, level: PrivateLevel): Edge {
  if (level === 'off' || !edge.metadata) return edge;
  const metadata: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(edge.metadata)) {
    if (key === 'event') metadata[key] = '(hidden)';
    else metadata[key] = typeof value === 'string' && key !== 'registeredAt' ? privateReference(value) : value;
  }
  return { ...edge, metadata };
}

/**
 * The name of a call can be a whole expression, with arguments, line breaks and
 * comments: `open("key.pem").read`. Only the chain of names is kept, as in
 * `open(…).read`.
 */
export function privateReference(name: string): string {
  if (!/["'`(){}[\]=#\s]/.test(name)) return name;
  let text = (stripValues(name, '') ?? '')
    .replace(/(^|\s)(#|\/\/).*/g, '$1')
    .replace(/\\?\s+/g, ' ');
  for (let before = ''; before !== text;) {
    before = text;
    text = text.replace(/\([^(){}[\]]*\)|\[[^(){}[\]]*\]|\{[^(){}[\]]*\}/g, '\u0000');
  }
  text = text.replace(/\u0000/g, '(…)').replace(/ ?(\.|::|->|\(…\)) ?/g, '$1').trim();
  return text && !/[\s"'`{}[\]=#,]|\((?!…\))/.test(text) ? text : HIDDEN;
}

function stripResult(value: unknown, level: PrivateLevel): unknown {
  const strip = (v: unknown): unknown => stripResult(v, level);
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(strip);
  if (value instanceof Map) return new Map([...value].map(([k, v]) => [k, strip(v)]));
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  const row = value as Record<string, unknown>;
  if ('qualifiedName' in row && 'filePath' in row && 'kind' in row) return privateNode(value as Node, level);
  if ('source' in row && 'target' in row && 'kind' in row) return privateEdge(value as Edge, level);
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, strip(v)]));
}

/**
 * A view of a graph whose methods return stripped nodes and edges. The shared
 * database of a private repo holds none of what this removes. It is for the
 * graphs that still do: the local one, and a shared one published before the
 * setting was turned on or by an owner who does not use it.
 */
export function privateView<T extends object>(graph: T, level: PrivateLevel): T {
  if (level === 'off') return graph;
  return new Proxy(graph, {
    get(target, key) {
      const member = Reflect.get(target, key, target) as unknown;
      if (typeof member !== 'function') return member;
      return (...args: unknown[]): unknown => {
        const result = member.apply(target, args) as unknown;
        if (key === 'getRemoteGraphOps') return result && privateView(result as object, level);
        return result instanceof Promise ? result.then((v) => stripResult(v, level)) : stripResult(result, level);
      };
    },
  });
}
