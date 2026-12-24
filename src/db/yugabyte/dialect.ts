/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * GoogleSQL → YSQL for the relational subset the stores use.
 *
 * The shared stores (spanner-store.ts, registry-store.ts, job-ledger.ts) hold
 * about 80 plain queries whose text is the same in both dialects apart from a
 * handful of constructs. Translating those here means an upstream query change
 * reaches this backend without a second copy to maintain. The input is
 * tokenized, never pattern-replaced as text, so literals and comments are
 * safe, and constructs with a different meaning in PostgreSQL are rejected
 * instead of passed through.
 *
 * Queries with no one-to-one form (GRAPH, SEARCH/SCORE, UNNEST of structs) are
 * written natively in queries.ts.
 */

export interface CompiledQuery {
  readonly text: string;
  /** Parameter names in `$1..$n` order. */
  readonly names: readonly string[];
}

export class UnsupportedSqlError extends Error {
  constructor(what: string, sql: string) {
    super(`YugabyteDB backend cannot run this query: ${what} — ${sql.replace(/\s+/g, ' ').trim().slice(0, 160)}`);
    this.name = 'UnsupportedSqlError';
  }
}

type TokenKind = 'space' | 'word' | 'param' | 'string' | 'symbol';
interface Token {
  kind: TokenKind;
  text: string;
}

const TOKEN_RE = new RegExp(
  [
    String.raw`(?<space>\s+|--[^\n]*)`,
    String.raw`(?<hint>@\{[^}]*\})`,
    String.raw`(?<operator>@@|<@|@>|::|\|\||[<>!]=|<>)`,
    String.raw`(?<param>@[A-Za-z_]\w*)`,
    String.raw`(?<string>'(?:[^']|'')*')`,
    String.raw`(?<word>[A-Za-z_]\w*|\d+(?:\.\d+)?)`,
    String.raw`(?<symbol>[^\s\w])`,
  ].join('|'),
  'gy'
);

function tokenize(sql: string): Token[] {
  const out: Token[] = [];
  TOKEN_RE.lastIndex = 0;
  while (TOKEN_RE.lastIndex < sql.length) {
    const m = TOKEN_RE.exec(sql);
    if (!m) throw new UnsupportedSqlError('unrecognized syntax', sql);
    const g = m.groups!;
    const text = m[0];
    if (g.hint) continue; // Spanner index/optimizer hints: YugabyteDB plans on its own.
    if (g.space) out.push({ kind: 'space', text: ' ' });
    else if (g.param) out.push({ kind: 'param', text: text.slice(1) });
    else if (g.string) {
      // GoogleSQL treats a backslash as an escape; PostgreSQL does not.
      if (text.includes('\\')) throw new UnsupportedSqlError('backslash in a string literal', sql);
      out.push({ kind: 'string', text });
    } else if (g.word) out.push({ kind: 'word', text });
    else {
      if (text === '"' || text === '`') throw new UnsupportedSqlError(`${text} quoting`, sql);
      out.push({ kind: 'symbol', text });
    }
  }
  return out;
}

const UNSUPPORTED_WORDS = new Set(['GRAPH', 'STRUCT', 'UNNEST']);
/** Rejected only as calls: these are also ordinary column names. */
const UNSUPPORTED_FUNCTIONS = new Set(['SEARCH', 'SCORE', 'SEARCH_SUBSTRING', 'SAFE_TO_JSON']);
/** Words that may follow a derived table without being its alias. */
const NOT_AN_ALIAS = new Set([
  'WHERE', 'GROUP', 'ORDER', 'LIMIT', 'HAVING', 'UNION', 'ON', 'JOIN', 'LEFT', 'INNER', 'CROSS', 'OFFSET',
]);

function compile(sql: string): CompiledQuery {
  const tokens = tokenize(sql);
  const names: string[] = [];
  const placeholder = (name: string): string => {
    let i = names.indexOf(name);
    if (i < 0) i = names.push(name) - 1;
    return `$${i + 1}`;
  };
  /** Index of the next non-space token at or after `i`. */
  const next = (i: number): number => {
    while (tokens[i]?.kind === 'space') i++;
    return i;
  };
  const isWord = (i: number, word: string): boolean =>
    tokens[i]?.kind === 'word' && tokens[i]!.text.toUpperCase() === word;
  const isSymbol = (i: number, text: string): boolean => tokens[i]?.kind === 'symbol' && tokens[i]!.text === text;

  let out = '';
  let derived = 0;
  const parens: boolean[] = []; // true = opened a derived table
  let lastWord = '';

  /** Matches `UNNEST(@name)` from token `i`; returns the end index and name. */
  const matchUnnest = (i: number): { end: number; name: string } | null => {
    if (!isWord(i, 'UNNEST')) return null;
    const open = next(i + 1);
    const param = next(open + 1);
    const close = next(param + 1);
    if (!isSymbol(open, '(') || tokens[param]?.kind !== 'param' || !isSymbol(close, ')')) return null;
    return { end: close, name: tokens[param]!.text };
  };

  const emit = (from: number, to: number): void => {
    for (let i = from; i < to; i++) {
      const t = tokens[i]!;
      if (t.kind === 'param') {
        out += placeholder(t.text);
        lastWord = '';
        continue;
      }
      if (t.kind === 'word') {
        const upper = t.text.toUpperCase();
        // x [NOT] IN UNNEST(@p)
        const negated = upper === 'NOT' && isWord(next(i + 1), 'IN');
        if (upper === 'IN' || negated) {
          const inAt = negated ? next(i + 1) : i;
          const m = matchUnnest(next(inAt + 1));
          if (m) {
            out += `${negated ? '<> ALL' : '= ANY'}(${placeholder(m.name)})`;
            i = m.end;
            lastWord = '';
            continue;
          }
        }
        if (upper === 'CURRENT_TIMESTAMP') {
          const open = next(i + 1);
          const close = next(open + 1);
          if (!isSymbol(open, '(') || !isSymbol(close, ')')) throw new UnsupportedSqlError(t.text, sql);
          out += 'statement_timestamp()';
          i = close;
          lastWord = '';
          continue;
        }
        if (upper === 'TIMESTAMP_DIFF') {
          i = emitTimestampDiff(i);
          lastWord = '';
          continue;
        }
        if (UNSUPPORTED_WORDS.has(upper) || (UNSUPPORTED_FUNCTIONS.has(upper) && isSymbol(next(i + 1), '('))) {
          throw new UnsupportedSqlError(t.text, sql);
        }
        lastWord = upper;
        out += t.text;
        continue;
      }
      if (t.kind === 'symbol' && t.text === '(') {
        parens.push(lastWord === 'FROM' || lastWord === 'JOIN');
        lastWord = '';
      } else if (t.kind === 'symbol' && t.text === ')') {
        out += t.text;
        lastWord = '';
        // PostgreSQL 15 requires an alias on every derived table.
        if (parens.pop()) {
          const after = tokens[next(i + 1)];
          if (after?.kind !== 'word' || NOT_AN_ALIAS.has(after.text.toUpperCase())) out += ` AS derived_${++derived}`;
        }
        continue;
      } else if (t.kind !== 'space') {
        lastWord = '';
      }
      out += t.text;
    }
  };

  /** TIMESTAMP_DIFF(a, b, MILLISECOND), truncated toward zero like GoogleSQL. */
  const emitTimestampDiff = (start: number): number => {
    const open = next(start + 1);
    const commas: number[] = [];
    let depth = 0;
    let close = open;
    for (; close < tokens.length; close++) {
      if (isSymbol(close, '(')) depth++;
      else if (isSymbol(close, ')') && --depth === 0) break;
      else if (isSymbol(close, ',') && depth === 1) commas.push(close);
    }
    if (commas.length !== 2 || !isWord(next(commas[1]! + 1), 'MILLISECOND')) {
      throw new UnsupportedSqlError('TIMESTAMP_DIFF with a part other than MILLISECOND', sql);
    }
    out += 'trunc(extract(epoch FROM ((';
    emit(open + 1, commas[0]!);
    out += ') - (';
    emit(commas[0]! + 1, commas[1]!);
    out += '))) * 1000)::int8';
    return close;
  };

  emit(0, tokens.length);
  return { text: out.trim(), names };
}

const CACHE_LIMIT = 500;
const cache = new Map<string, CompiledQuery>();

/** Compile a query, caching by text (the stores reuse a small fixed set). */
export function compileQuery(sql: string): CompiledQuery {
  const hit = cache.get(sql);
  if (hit) return hit;
  const compiled = compile(sql);
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(sql, compiled);
  return compiled;
}

/** PostgreSQL text cannot hold U+0000 and Spanner's can; store U+FFFD instead. */
export function toYsqlText(s: string): string {
  return s.includes('\0') ? s.replaceAll('\0', '\uFFFD') : s;
}

function bindValue(v: unknown): unknown {
  if (typeof v === 'string') return toYsqlText(v);
  if (Array.isArray(v)) return v.map(bindValue);
  return v;
}

export function bindParams(
  query: CompiledQuery,
  params: Record<string, unknown> | undefined,
  sql: string
): unknown[] {
  return query.names.map((name) => {
    const value = params?.[name];
    if (value === undefined) throw new UnsupportedSqlError(`parameter @${name} has no value`, sql);
    return bindValue(value);
  });
}

/**
 * Serialize rows for json_populate_recordset, replacing the two things
 * PostgreSQL's JSON parser rejects: U+0000 and unpaired surrogates.
 * (JSON.stringify only ever emits `\udXXX` for an unpaired one.)
 */
export function toYsqlJson(rows: unknown[]): string {
  const json = JSON.stringify(rows);
  if (!json.includes('\\u0000') && !json.includes('\\ud')) return json;
  // Consume whole escapes so an escaped backslash before "u0000" is untouched.
  return json.replace(/\\(?:u0000|ud[89a-f][0-9a-f]{2}|.)/g, (esc) =>
    esc.length === 6 ? '\\ufffd' : esc
  );
}
