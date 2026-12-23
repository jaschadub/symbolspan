/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Native YSQL for the store methods whose Spanner form has no one-to-one
 * translation: property-graph traversals, full-text search, and joins over an
 * array of structs. Each keeps the result contract of the method it stands in
 * for in ../spanner-store.ts.
 */

type Query = <T>(sql: string, params?: Record<string, unknown>) => Promise<T[]>;

export interface Witness {
  sink: string;
  hops: number;
  pathIds: string[];
}

/** Longest call path the witness search follows (`{1,7}` in the GQL form). */
const MAX_WITNESS_HOPS = 7;
/** ts_rank weights for tsvector labels {D, C, B, A}: docstring 1, signature 2,
 *  qualified name 5, name 20 — the weights every other backend uses. */
const RANK_WEIGHTS = "'{0.05, 0.1, 0.25, 1}'";

export class YugabyteQueries {
  constructor(private readonly q: Query) {}

  // --- graph traversal -----------------------------------------------------

  /**
   * One shortest `calls` path from each seed to each sink it can reach,
   * deepest first. Breadth-first, one query per level for all seeds together;
   * a node's callees are fetched once however many seeds reach it.
   */
  async flowWitnesses(seedIds: string[], sinkIds: string[]): Promise<Array<Witness & { seed: string }>> {
    const sinks = new Set(sinkIds);
    const callees = new Map<string, string[]>();
    const found: Array<Witness & { seed: string }> = [];
    let searches = [...new Set(seedIds)].map((seed) => ({
      seed,
      cameFrom: new Map<string, string | null>([[seed, null]]),
      frontier: [seed],
      missing: sinks.size - (sinks.has(seed) ? 1 : 0),
    }));
    searches = searches.filter((s) => s.missing > 0);

    for (let hops = 1; hops <= MAX_WITNESS_HOPS && searches.length > 0; hops++) {
      const unknown = [...new Set(searches.flatMap((s) => s.frontier))].filter((id) => !callees.has(id));
      if (unknown.length > 0) {
        for (const id of unknown) callees.set(id, []);
        const rows = await this.q<{ id: string; target: string }>(
          `SELECT DISTINCT e.id, e.target FROM edges e JOIN nodes n ON n.id = e.target
           WHERE e.id = ANY(@ids) AND e.kind = 'calls' ORDER BY e.id, e.target`,
          { ids: unknown }
        );
        for (const r of rows) callees.get(r.id)!.push(r.target);
      }
      for (const s of searches) {
        const reached: string[] = [];
        for (const from of s.frontier) {
          for (const to of callees.get(from) ?? []) {
            if (s.cameFrom.has(to)) continue;
            s.cameFrom.set(to, from);
            reached.push(to);
            if (!sinks.has(to)) continue;
            s.missing--;
            const pathIds: string[] = [];
            for (let at: string | null = to; at !== null; at = s.cameFrom.get(at) ?? null) pathIds.unshift(at);
            found.push({ seed: s.seed, sink: to, hops, pathIds });
          }
        }
        s.frontier = reached;
      }
      searches = searches.filter((s) => s.missing > 0 && s.frontier.length > 0);
    }
    return found.sort((a, b) => b.hops - a.hops);
  }

  /** Nodes within two edges of any anchor, following edges either way. */
  async neighborhoodIds(ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const rows = await this.q<{ id: string }>(
      `WITH near AS MATERIALIZED (
         SELECT n.id FROM (
           SELECT target AS id FROM edges WHERE id = ANY(@ids)
           UNION SELECT id FROM edges WHERE target = ANY(@ids)
         ) AS h JOIN nodes n ON n.id = h.id
       ), far AS (
         SELECT e.target AS id FROM edges e JOIN near ON e.id = near.id
         UNION SELECT e.id FROM edges e JOIN near ON e.target = near.id
       )
       SELECT id FROM near UNION SELECT n.id FROM far JOIN nodes n ON n.id = far.id`,
      { ids }
    );
    return rows.map((r) => r.id);
  }

  /** Nodes reachable in 1..maxDepth steps along edges of the given kinds. */
  async directedClosureIds(
    id: string,
    direction: 'outgoing' | 'incoming',
    kinds: string[],
    maxDepth: number
  ): Promise<string[]> {
    const [from, to] = direction === 'outgoing' ? ['id', 'target'] : ['target', 'id'];
    const rows = await this.q<{ id: string }>(
      `WITH RECURSIVE walk (id, depth) AS (
         SELECT id, 0 FROM nodes WHERE id = @id
         UNION
         SELECT e.${to}, walk.depth + 1
         FROM walk JOIN edges e ON e.${from} = walk.id
         WHERE walk.depth < ${Math.trunc(maxDepth)} AND e.kind = ANY(@kinds)
       )
       SELECT DISTINCT n.id FROM walk JOIN nodes n ON n.id = walk.id WHERE walk.depth > 0`,
      { id, kinds }
    );
    return rows.map((r) => r.id);
  }

  // --- search --------------------------------------------------------------

  /**
   * Rows matching any term, best first, then names containing the raw query.
   *
   * One index scan per term joined with UNION ALL, because a YugabyteDB GIN
   * index cannot serve an OR inside a single tsquery. A term that splits into
   * several tokens ("foo_bar") must match all of them. Rare terms count for
   * more, as with bm25.
   */
  async fullText<T extends { id: string }>(
    columns: string,
    terms: string[],
    substring: string,
    filter: { sql: string; params: Record<string, unknown> },
    limit: number,
    offset: number
  ): Promise<Array<T & { score: number }>> {
    const queries = [
      ...new Set(
        terms
          .map((t) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((tok) => `'${tok}'`).join(' & '))
          .filter(Boolean)
      ),
    ];
    const cols = columns.split(',').map((c) => `n.${c.trim()}`).join(', ');
    const wanted = offset + limit;
    let hits: Array<T & { score: number }> = [];
    if (queries.length > 0) {
      const params: Record<string, unknown> = { ...filter.params };
      const legs = queries.map((tsquery, i) => {
        params[`ts${i}`] = tsquery;
        return `(SELECT id, 20 * ts_rank(${RANK_WEIGHTS}, search_tsv, CAST(@ts${i} AS tsquery))
                   * ln(1 + 1000000.0 / count(*) OVER ()) AS score
                 FROM nodes WHERE search_tsv @@ CAST(@ts${i} AS tsquery)${filter.sql})`;
      });
      hits = await this.q<T & { score: number }>(
        `SELECT ${cols}, CAST(h.score AS float8) AS score
         FROM (SELECT id, sum(score) AS score FROM (${legs.join(' UNION ALL ')}) AS legs
               GROUP BY id ORDER BY score DESC, id LIMIT ${Math.trunc(wanted)}) AS h
         JOIN nodes n ON n.id = h.id ORDER BY h.score DESC, n.id`,
        params
      );
    }
    if (hits.length < wanted && substring) {
      const seen = new Set(hits.map((h) => h.id));
      const extra = await this.q<T>(
        `SELECT ${cols} FROM nodes n WHERE strpos(name_lower, @sub) > 0${filter.sql}
         ORDER BY length(name), id LIMIT ${Math.trunc(wanted)}`,
        { ...filter.params, sub: substring.toLowerCase() }
      );
      for (const row of extra) if (!seen.has(row.id)) hits.push({ ...row, score: 0 });
    }
    return hits.slice(offset, wanted);
  }

  /** Names whose segments cover at least `minWords` distinct query words. */
  async segmentCoOccurrence(
    variants: Array<{ segment: string; word: string }>,
    minWords: number,
    limit: number
  ): Promise<Array<{ name: string; matches: number }>> {
    return this.q<{ name: string; matches: number }>(
      `SELECT v.name, COUNT(DISTINCT m.word) AS matches
       FROM name_segment_vocab v
       JOIN json_to_recordset(CAST(@pairs AS json)) AS m (segment text, word text) ON v.segment = m.segment
       GROUP BY v.name
       HAVING COUNT(DISTINCT m.word) >= ${Math.trunc(minWords)}
       ORDER BY matches DESC, LENGTH(v.name) ASC, v.name
       LIMIT ${Math.trunc(limit)}`,
      { pairs: JSON.stringify(variants) }
    );
  }
}

/** Spanner's ROW DELETION POLICY on index_jobs, applied by whoever opens the
 *  registry for writing. Child rows go with their job. */
export const PRUNE_EXPIRED_JOBS_SQL = `DELETE FROM index_jobs WHERE created_at < now() - INTERVAL '90 days'`;
