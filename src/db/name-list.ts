/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * All distinct symbol names in one string, to find the names that contain a
 * word. `name LIKE '%word%'` reads every node, and one explore asks for dozens
 * of words: on a graph of 500,000 nodes that took seconds.
 */

import type { SqliteDatabase } from './sqlite-adapter';

/** Writes that did not change the graph, per connection. */
const ignored = new WeakMap<SqliteDatabase, number>();

const totalChanges = (db: SqliteDatabase): number =>
  (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;

/** Changes when any connection writes to the graph, this one included. */
export function graphVersion(db: SqliteDatabase): string {
  // data_version moves when another connection writes, total_changes when this one does.
  return `${db.pragma('main.data_version', { simple: true })}:${totalChanges(db) - (ignored.get(db) ?? 0)}`;
}

/** Write something derived from the graph, which leaves graphVersion as it is. */
export function withoutNewVersion(db: SqliteDatabase, write: () => void): void {
  const before = totalChanges(db);
  try {
    write();
  } finally {
    ignored.set(db, (ignored.get(db) ?? 0) + totalChanges(db) - before);
  }
}

/** SQLite's LIKE ignores case for ASCII letters only. */
const fold = (s: string): string => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());

export class NameList {
  private version = '';
  /** Shortest names first, each between line breaks. */
  private names = '\n';
  private folded = '\n';
  /** Where the names of each length or longer start. */
  private starts: number[] = [];

  constructor(private readonly db: SqliteDatabase) {}

  /** The names that contain `word`, shortest first. Null if `word` needs LIKE. */
  containing(word: string): string[] | null {
    if (word === '' || /[%_\n]/.test(word)) return null;
    this.refresh();
    const wanted = fold(word);
    const out: string[] = [];
    for (let at = this.folded.indexOf(wanted); at >= 0;) {
      const start = this.folded.lastIndexOf('\n', at) + 1;
      const end = this.folded.indexOf('\n', at);
      out.push(this.names.slice(start, end));
      at = this.folded.indexOf(wanted, end);
    }
    return out;
  }

  /** The names with a length from `min` to `max`. */
  ofLength(min: number, max: number): string[] {
    this.refresh();
    const from = this.starts[Math.max(0, min)] ?? this.names.length;
    const to = this.starts[max + 1] ?? this.names.length;
    return this.names.slice(from, to).split('\n').filter(Boolean);
  }

  private refresh(): void {
    const version = graphVersion(this.db);
    if (version === this.version) return;
    // A name with a line break cannot be a symbol anyone searches for.
    const rows = this.db.prepare('SELECT DISTINCT name FROM nodes').all() as Array<{ name: string }>;
    const names = rows.map((r) => r.name).filter((n) => !n.includes('\n'));
    // By code points, as length() in SQLite counts.
    const length = new Map(names.map((n) => [n, /[\ud800-\udbff]/.test(n) ? [...n].length : n.length]));
    names.sort((a, b) => length.get(a)! - length.get(b)!);
    this.names = `\n${names.join('\n')}\n`;
    this.folded = fold(this.names);
    this.starts = [];
    let at = 1;
    for (const n of names) {
      while (this.starts.length <= length.get(n)!) this.starts.push(at);
      at += n.length + 1;
    }
    this.version = version;
  }
}
