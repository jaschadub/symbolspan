/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Stateless-writer hydration (task #25, level 2). An ephemeral CI runner has
 * no cached `.symbolspan/`; instead of re-deriving the whole graph (a full
 * index), it pulls FROM Spanner exactly the state the incremental sync
 * machinery reads, into the per-run scratch database:
 *
 *   1. the file inventory (raw content hashes + derivation parts) — change
 *      detection then works exactly as if the scratch were a warm cache;
 *   2. the changed files' OLD node rows + cross-file incoming edges (+ their
 *      source nodes) — the #899 snapshot/reattach path behaves identically
 *      to a stateful writer;
 *   3. resolution candidates for every name the changed files reference
 *      (names collected by pre-parsing just the changed files);
 *   4. the #1240 retry queue rows whose tails match names the changed files
 *      now define;
 *   5. bridge-family rows (implementers of changed-file supertypes, their
 *      method sets) + the scip-verified override edges SOURCED from the
 *      pulled nodes, for the sync-scoped bridge re-synthesis;
 *   6. ALL rows of the unchanged files the push will replace anyway, because
 *      the supplied SCIP artifact holds a new document for them.
 *
 * The invariant behind 6: the push REPLACES a file's remote rows with the
 * scratch's copy, so it must never replace a file the scratch holds only part
 * of. A file is replaced when its push fingerprint (content ∥ extractor version
 * ∥ SCIP document) moves or when the sync re-binds one of its edges:
 *   - new content, or rows from another extractor version → the sync
 *     re-extracts the file, so its rows are complete by construction;
 *   - only a new SCIP document → pulled whole here (6), before the overlay
 *     runs: it attributes a reference to the innermost node it can see;
 *   - re-bound → known only after the sync: hydrateDirtyFilesForPush.
 *
 * Everything is a handful of batched reads scoped to the changed set — never
 * the whole graph (pulling everything would cost as much as re-indexing). The
 * ONLY read that scales with total repo size is the file inventory, which
 * change detection inherently needs.
 *
 * Concurrency: the reads form a shallow 2-level DAG and are fired
 * concurrently under one shared budget (SPANNERCG_HYDRATE_READ_CONCURRENCY /
 * SPANNERCG_HYDRATE_CHUNK); dependent reads chain off their parent promise so
 * they launch the moment it resolves.
 *
 * Memory (the mega-repo constraint): NODE reads STREAM — rows arrive in
 * bounded batches and are written into the scratch immediately, so no read
 * ever holds its full result as JS objects (a mega-repo candidates pull is
 * hundreds of thousands of wide rows). Write-on-arrival is safe for nodes
 * because every source pulls from the same immutable remote snapshot: two
 * pulls of the same node id carry IDENTICAL content, and insertNodesOnce
 * inserts each id exactly once — so arrival order cannot change what the
 * scratch contains. EDGE and retry-row writes stay at ordered barriers: the
 * scratch enforces foreign keys (an edge whose endpoint isn't inserted yet
 * would be silently dropped), so each edge write awaits the node reads that
 * carry its endpoints. The scip-override pull runs last, keyed by the full
 * pulled-node id set — by then every possible endpoint is present.
 *
 * Determinism note: hydration only seeds state the normal sync then reads;
 * the acceptance bar is the same golden oracle as every other sync mode
 * (stateless sync ≡ full index). SPANNERCG_VERBOSE prints `[hydrate-timing]`
 * lines — one per read with total wall, rows, semaphore queue-wait, and
 * client-side processing time, plus a TOTAL line with peak RSS — the
 * instrumentation that attributes hydrate cost to server vs network vs our
 * own client work at any repo scale.
 */

import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import type { QueryBuilder } from './queries';
import type { SpannerStore } from './spanner-store';
import { pushVersion } from './spanner-push';
import { PRIVATE_MODE_KEY, configuredPrivateLevel, publishLevel, recordedPrivateLevel } from '../private-mode';
import type { Node, Edge, UnresolvedReference } from '../types';

export interface HydrateResult {
  inventory: number;
  /** Files the sync re-extracts: new content, or rows from another extractor version. */
  changed: string[];
  removed: string[];
  /** Unchanged files with a new SCIP document, pulled whole. */
  rescipped: string[];
  /** Names whose failed retry rows were pulled, from every file. */
  retryNames: string[];
  pulledNodes: number;
  pulledEdges: number;
  pulledRefs: number;
  /** Wall-clock of the whole hydrate (all remote reads), ms — for measurement. */
  hydrateMs: number;
}

function envInt(name: string, def: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return def;
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function chunk<T>(arr: readonly T[], size: number): T[][] {
  if (arr.length <= size) return arr.length ? [arr as T[]] : [];
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Fair FIFO semaphore — bounds how many Spanner reads are in flight at once
 *  across every read AND every chunk, so a huge fan-out can't open hundreds of
 *  streams. Hands a released permit straight to the next waiter. */
class Semaphore {
  private avail: number;
  private q: Array<() => void> = [];
  constructor(n: number) { this.avail = Math.max(1, n); }
  acquire(): Promise<void> {
    if (this.avail > 0) { this.avail--; return Promise.resolve(); }
    return new Promise<void>((res) => this.q.push(res));
  }
  release(): void {
    const w = this.q.shift();
    if (w) w(); else this.avail++;
  }
  async run<R>(fn: () => Promise<R>): Promise<R> {
    await this.acquire();
    try { return await fn(); } finally { this.release(); }
  }
}

/** Per-read instrumentation record (one [hydrate-timing] line each). */
interface ReadTiming {
  name: string;
  ms: number;        // wall from launch to completion (includes queue wait)
  keys: number;      // key-list size (0 for keyless reads)
  chunks: number;
  rows: number;      // rows received
  queueMs: number;   // summed semaphore wait across chunks
  procMs: number;    // summed client-side processing (convert + scratch write)
}

type FailedRefRow = Parameters<QueryBuilder['insertFailedRefRow']>[0];

/**
 * Pull every remote row the push deletes when it replaces `files`: their nodes,
 * the edges they own, the edges other files own INTO them, and their retry
 * rows. `replaced` are the files the sync re-derives; their remote rows are
 * obsolete and never enter the scratch from here.
 */
async function pullWholeFiles(opts: {
  queries: QueryBuilder;
  store: SpannerStore;
  files: readonly string[];
  replaced: ReadonlySet<string>;
  chunkSize: number;
  read: <R>(name: string, keys: readonly string[], fn: (keys: string[]) => Promise<R[]>) => Promise<R[]>;
  insertNodes: (nodes: Node[]) => void;
  keepOwnEdge: (edge: Edge) => boolean;
  keepRef: (ref: FailedRefRow) => boolean;
}): Promise<{ edges: number; refs: number }> {
  const { queries, store, files, replaced, read } = opts;
  const own = new Set(files);
  let edgeCount = 0;
  let refCount = 0;
  // One chunk of files at a time: an artifact refresh can cover a whole repo,
  // and the edge rows of a chunk are buffered.
  for (const part of chunk(files, opts.chunkSize)) {
    const [nodes, ownEdges, incoming, refs] = await Promise.all([
      read('fileNodes', part, (c) => store.getNodesByFilePaths(c)),
      read('fileEdges', part, (c) => store.getEdgesBySourceFiles(c)),
      read('fileIncoming', part, (c) => store.getIncomingEdgesForFiles(c)),
      read('fileRefs', part, (c) => store.getFailedRefsByFilePaths(c)),
    ]);
    opts.insertNodes(nodes);
    const edges: Edge[] = ownEdges.filter(opts.keepOwnEdge);
    for (const { targetName: _n, targetKind: _k, sourceFilePath, ...edge } of incoming) {
      if (!own.has(sourceFilePath) && !replaced.has(sourceFilePath)) edges.push(edge);
    }
    // The scratch drops an edge whose endpoint it does not hold.
    const endpoints = [...new Set(edges.flatMap((e) => [e.source, e.target]))];
    const held = queries.getNodesByIds(endpoints);
    const missing = endpoints.filter((id) => !held.has(id));
    const far = await read('fileEndpoints', missing, async (c) => [...(await store.getNodesByIds(c)).values()]);
    opts.insertNodes(far.filter((n) => !replaced.has(n.filePath)));
    queries.insertEdges(edges);
    edgeCount += edges.length;
    for (const row of refs as unknown as FailedRefRow[]) {
      if (!opts.keepRef(row)) continue;
      try {
        queries.insertFailedRefRow(row);
        refCount++;
      } catch { /* shape drift — retry is best-effort */ }
    }
  }
  return { edges: edgeCount, refs: refCount };
}

export async function hydrateScratchFromRemote(opts: {
  queries: QueryBuilder;
  store: SpannerStore;
  projectRoot: string;
  scipIndexPath?: string | string[];
}): Promise<HydrateResult> {
  const { queries, store, projectRoot } = opts;

  // CHUNK's floor of 1 is a test hook: forcing every key into its own chunk
  // exercises the cross-chunk merge determinism with tiny fixtures.
  const CONCURRENCY = envInt('SPANNERCG_HYDRATE_READ_CONCURRENCY', 8, 1, 64);
  const CHUNK = envInt('SPANNERCG_HYDRATE_CHUNK', 2000, 1, 100_000);
  const VERBOSE = process.env.SPANNERCG_VERBOSE === '1';
  const sem = new Semaphore(CONCURRENCY);
  const tStart = Date.now();
  const timings: ReadTiming[] = [];
  let rssPeak = 0;
  const sampleRss = () => {
    const rss = process.memoryUsage().rss;
    if (rss > rssPeak) rssPeak = rss;
  };
  sampleRss();

  // A no-op catch attached at launch: the barrier section below awaits these
  // promises one stage at a time, and an early rejection in a not-yet-awaited
  // read must park until its stage awaits it — not trip the process-level
  // unhandledRejection handler mid-pipeline. The await still rethrows.
  const armed = <T>(p: Promise<T>): Promise<T> => { p.catch(() => undefined); return p; };
  const flat = <R>(parts: R[][]): R[] => parts.flat();

  // ── Scratch node writer, defined FIRST: streamed reads write through it on
  // arrival. insertNodes is an upsert (REPLACE = DELETE+INSERT, cascading
  // edges away), and the pulls overlap (a retry ref's from-node is often also
  // an incoming-edge source) — this guard inserts each node id exactly once,
  // and since every pull reads the same remote snapshot, whichever copy lands
  // first is byte-identical to any other. Synchronous, so interleaved stream
  // batches can't race it. ──
  const insertedIds = new Set<string>();
  let pulledNodes = 0;
  let pulledEdges = 0;
  let pulledRefs = 0;
  const insertNodesOnce = (nodes: Node[]): void => {
    const fresh = nodes.filter((n) => !insertedIds.has(n.id));
    for (const n of fresh) insertedIds.add(n.id);
    if (fresh.length > 0) queries.insertNodes(fresh);
    pulledNodes += fresh.length;
  };

  // A buffered key-list read split into chunks under the shared budget (used
  // for the small edge/ref reads whose rows must be written at a barrier).
  // SAFE only for a single positive `IN UNNEST(@keys)` predicate.
  const fan = async <K, R>(name: string, keys: readonly K[], fn: (c: K[]) => Promise<R[]>): Promise<R[]> => {
    const t0 = Date.now();
    const chunks = chunk(keys, CHUNK);
    let queueMs = 0;
    const parts = await Promise.all(chunks.map(async (c) => {
      const tq = Date.now();
      await sem.acquire();
      queueMs += Date.now() - tq;
      try { return await fn(c); } finally { sem.release(); }
    }));
    const rows = parts.reduce((n, p) => n + p.length, 0);
    timings.push({ name, ms: Date.now() - t0, keys: keys.length, chunks: chunks.length, rows, queueMs, procMs: 0 });
    sampleRss();
    return flat(parts);
  };

  // A STREAMED key-list read: each chunk's rows arrive in bounded batches and
  // are written into the scratch immediately (the sink is closed over by the
  // chunk runner) — peak memory is one batch, never the result set.
  const streamFan = async <K>(
    name: string,
    keys: readonly K[],
    runChunk: (c: K[]) => Promise<{ rows: number; firstRowMs: number; procMs: number }>,
  ): Promise<void> => {
    const t0 = Date.now();
    const chunks = chunk(keys, CHUNK);
    let queueMs = 0;
    let procMs = 0;
    let rows = 0;
    await Promise.all(chunks.map(async (c) => {
      const tq = Date.now();
      await sem.acquire();
      queueMs += Date.now() - tq;
      try {
        const stats = await runChunk(c);
        rows += stats.rows;
        procMs += stats.procMs;
      } finally { sem.release(); }
    }));
    timings.push({ name, ms: Date.now() - t0, keys: keys.length, chunks: chunks.length, rows, queueMs, procMs });
    sampleRss();
  };
  const nodeSink = (nodes: Node[]): void => insertNodesOnce(nodes);

  // ── 1. inventory (gates change detection; the one repo-sized read) ────────
  const tInv = Date.now();
  const inventory = await sem.run(() => store.getAllFiles());
  queries.partialGraph = inventory.length > 0;
  timings.push({ name: 'files', ms: Date.now() - tInv, keys: 0, chunks: 1, rows: inventory.length, queueMs: 0, procMs: 0 });
  sampleRss();
  for (const f of inventory) {
    queries.upsertFile({
      path: f.path,
      contentHash: f.contentHash,
      language: f.language,
      size: f.size,
      modifiedAt: f.modifiedAt,
      indexedAt: f.indexedAt,
      nodeCount: f.nodeCount,
      errors: f.errors,
    });
    if (f.scipDocHash) {
      try { queries.setFileScipDocHash(f.path, f.scipDocHash); } catch { /* pre-migration */ }
    }
  }

  // ── change detection against the working tree ─────────────────────────────
  // (The sync's own reconcile will re-derive this; we need the set NOW to
  // scope the pulls. Raw-bytes hash against the pulled inventory.)
  const version = pushVersion(publishLevel(
    configuredPrivateLevel(projectRoot),
    recordedPrivateLevel(await store.getMetadata(PRIVATE_MODE_KEY))
  ));
  const changed: string[] = [];
  const removed: string[] = [];
  for (const f of inventory) {
    const abs = path.join(projectRoot, f.path);
    let bytes: Buffer;
    try {
      bytes = fs.readFileSync(abs);
    } catch {
      removed.push(f.path);
      continue;
    }
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (hash !== f.contentHash) changed.push(f.path);
    else if ((f.extractorVersion ?? '') !== version) {
      // The push would replace the file's rows, and the scratch holds only
      // some of them. Blank its record so that the sync extracts it again.
      queries.upsertFile({ ...f, contentHash: '', modifiedAt: 0 });
      changed.push(f.path);
    }
  }
  const affected = [...changed, ...removed];
  const affectedSet = new Set(affected);

  // ── Launch the change-scoped reads (they overlap the added-file scan +
  // pre-parse below). Node reads STREAM into the scratch on arrival. ──
  // Removed files count too: without their nodes the scratch drops the edges
  // into them, and sync has no references to put back in the retry queue.
  const pOldNodes = affected.length > 0
    ? armed(streamFan('oldNodes', affected, (c) => store.streamNodesByFilePaths(c, nodeSink)))
    : null;
  // Edges INTO the affected files: buffered (edge rows are few and must be
  // written at a barrier after their endpoint nodes). The cross-file condition
  // (source outside the affected set) is applied CLIENT-SIDE against the full
  // affected set — in SQL it was a NOT IN on the same key set, which both
  // forbade chunking and forced a slower plan.
  const pIncoming = affected.length > 0
    ? armed(fan('incoming', affected, (c) => store.getIncomingEdgesForFiles(c))
        .then((rows) => rows.filter((e) => !affectedSet.has(e.sourceFilePath))))
    : null;
  // The incoming edges' source nodes: chained off the filter, streamed.
  const pSrcNodes = pIncoming
    ? armed(pIncoming.then((inc) =>
        streamFan('incomingSrc', [...new Set(inc.map((e) => e.source))],
          (c) => store.streamNodesByIds(c, nodeSink))))
    : null;

  // Added files (on disk, not in the inventory) matter to the pulls too: a
  // NEW file's defined names drive the retry-queue pull (#1240 — last week's
  // dangling caller connects the moment its target appears), and its
  // referenced names need candidates. Use the real scanner so ignore rules
  // match the sync's own scan.
  const { scanDirectoryAsync } = await import('../extraction');
  const inventoryPaths = new Set(inventory.map((f) => f.path));
  const onDisk = await scanDirectoryAsync(projectRoot);
  const added = onDisk.filter((p) => !inventoryPaths.has(p));

  // ── 3+4+5: name-driven pulls (pre-parse the changed files) ────────────────
  const referenced = new Set<string>();
  const defined = new Set<string>();
  const definedClasses = new Set<string>();
  const { extractFromSource } = await import('../extraction');
  // The pre-parse runs before the sync has initialized anything — load the
  // grammar runtime explicitly or extractFromSource yields empty results.
  const { initGrammars, loadAllGrammars } = await import('../extraction/grammars');
  await initGrammars();
  await loadAllGrammars();
  const parseTargets = [...changed, ...added].filter((p) => fs.existsSync(path.join(projectRoot, p)));
  for (const rel of parseTargets) {
    try {
      const res = extractFromSource(rel, fs.readFileSync(path.join(projectRoot, rel), 'utf8'));
      for (const r of res.unresolvedReferences) {
        referenced.add(r.referenceName);
        const tail = r.referenceName.split(/::|\./).pop();
        if (tail) referenced.add(tail);
      }
      for (const n of res.nodes) {
        if (n.kind === 'file') continue;
        defined.add(n.name);
        if (n.kind === 'class' || n.kind === 'struct' || n.kind === 'interface' || n.kind === 'trait' || n.kind === 'protocol') {
          definedClasses.add(n.name);
        }
      }
    } catch { /* unparseable file — sync will surface it */ }
  }

  // ── The SCIP artifact, matched to files by the overlay's own path rule. ──
  // Unchanged files whose document is new will be re-pushed: see 6 above. The
  // names their documents (and the re-extracted files') refer to join the
  // candidates, so that the overlay finds its targets in the scratch.
  const rescipped: string[] = [];
  if (opts.scipIndexPath && inventory.length > 0) {
    const { createSuffixIndex, decodeScipDocSlice, hashScipDocuments, scipTargetNames } =
      await import('../extraction/scip-adapter');
    const onDiskSet = new Set(onDisk);
    const bySuffix = createSuffixIndex(() => onDisk, (p) => queries.findFileBySuffix(p));
    const docByFile = new Map<string, { docHash: string; slice: Buffer }>();
    for (const [relPath, doc] of [...hashScipDocuments(opts.scipIndexPath)].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const file = onDiskSet.has(relPath) ? relPath : bySuffix(relPath);
      if (file) docByFile.set(file, doc);
    }
    for (const f of inventory) {
      const doc = docByFile.get(f.path);
      if (doc && !affectedSet.has(f.path) && doc.docHash !== f.scipDocHash) rescipped.push(f.path);
    }
    for (const file of [...rescipped, ...parseTargets]) {
      const doc = docByFile.get(file);
      if (doc) for (const name of scipTargetNames(decodeScipDocSlice(doc.slice))) referenced.add(name);
    }
  }
  const rescippedSet = new Set(rescipped);

  // ── Launch the name-driven reads. ──
  // Candidates: the mega-scale volume read — STREAMED.
  const pCandidates = referenced.size > 0
    ? armed(streamFan('candidates', [...referenced],
        (c) => store.streamNodesByNames(c, nodeSink)))
    : null;
  // #1240 retry rows: buffered (narrow rows; written at a barrier after their
  // from-nodes). Sorted by seq to keep the retry order independent of chunk
  // scheduling.
  const pRetry = defined.size > 0
    ? armed(fan('failedRefs', [...defined], (c) => store.getFailedRefsByTails(c))
        .then((rows) => rows
          .filter((r) => !rescippedSet.has(r.file_path as string)) // pulled whole below
          .sort((a, b) => Number(a.seq ?? 0) - Number(b.seq ?? 0))))
    : null;
  const pFromNodes = pRetry
    ? armed(pRetry.then((rows) =>
        streamFan('retryFrom', [...new Set(rows.map((r) => r.from_node_id as string))],
          (c) => store.streamNodesByIds(c, nodeSink))))
    : null;
  // implements/extends edges targeting a changed-file supertype (buffered —
  // edges), then the implementer nodes (streamed) + method sets (buffered).
  const pFamEdges = definedClasses.size > 0
    ? armed(fan('implEdges', [...definedClasses], (c) => store.getImplementsEdgesByTargetNames(c)))
    : null;
  const famIds = pFamEdges
    ? armed(pFamEdges.then((edges) => [...new Set(edges.map((e) => e.source))]))
    : null;
  const pImplNodes = famIds
    ? armed(famIds.then((ids) =>
        streamFan('implNodes', ids, (c) => store.streamNodesByIds(c, nodeSink))))
    : null;
  const pFam = famIds
    ? armed(famIds.then((ids) => fan('classMethods', ids, async (c) => [await store.getMethodsOfClasses(c)])))
    : null;

  // ── ORDERED BARRIERS for the edge/ref writes ──────────────────────────────
  // Node rows already streamed into the scratch above; these barriers exist
  // for the writes the scratch's FOREIGN KEYS make order-sensitive: an edge
  // (or retry row) inserted before its endpoint node would be silently
  // dropped. Each write therefore awaits exactly the node reads that carry
  // its endpoints.
  if (pOldNodes) await pOldNodes;
  if (pSrcNodes) await pSrcNodes;
  if (pIncoming) {
    const incoming = await pIncoming; // endpoints: oldNodes (targets) + srcNodes (sources) — both settled
    queries.insertEdges(incoming.map(({ targetName: _n, targetKind: _k, sourceFilePath: _f, ...e }) => e));
    pulledEdges += incoming.length;
  }

  if (pCandidates) await pCandidates;

  if (pRetry) {
    // A retry row's from-node usually lives in an UNCHANGED file (that's the
    // whole point of #1240 — the caller isn't being re-extracted), so its node
    // must be in the scratch first or the local FK rejects the row.
    if (pFromNodes) await pFromNodes;
    for (const r of await pRetry) {
      try {
        queries.insertFailedRefRow(r as {
          from_node_id: string; reference_name: string; reference_kind: string;
          line: number; col: number; candidates: string | null;
          file_path: string; language: string; name_tail: string;
        });
        pulledRefs++;
      } catch { /* duplicate or shape drift — retry is best-effort */ }
    }
  }

  // ── The files with a new SCIP document, whole. Their scip edges stay behind:
  // the overlay derives them afresh from the new document. ──
  const rescippedIds = new Set<string>();
  if (rescipped.length > 0) {
    const pulled = await pullWholeFiles({
      queries, store, files: rescipped, replaced: affectedSet, chunkSize: CHUNK, read: fan,
      insertNodes: (nodes) => {
        for (const n of nodes) if (rescippedSet.has(n.filePath)) rescippedIds.add(n.id);
        insertNodesOnce(nodes);
      },
      keepOwnEdge: (e) => e.provenance !== 'scip',
      keepRef: () => true,
    });
    pulledEdges += pulled.edges;
    pulledRefs += pulled.refs;
  }
  const isCurrent = (e: Edge): boolean => e.provenance !== 'scip' || !rescippedIds.has(e.source);

  if (pFamEdges) {
    const famEdges = await pFamEdges;
    if (pImplNodes) await pImplNodes;
    const famParts = pFam ? await pFam : [];
    const famMethods: Node[] = famParts.flatMap((p) => p.methods);
    insertNodesOnce(famMethods);
    const famMethodEdges = famParts.flatMap((p) => p.edges);
    // Endpoints: implementers (implNodes, settled) + supertypes (changed
    // files → oldNodes, settled) + the method nodes inserted just above.
    queries.insertEdges([...famEdges, ...famMethodEdges].filter(isCurrent));
    pulledEdges += famEdges.length + famMethodEdges.length;
  }

  // ── FINAL: scip-verified overrides, SCOPED to the pulled nodes, streamed. ──
  // The repo-wide scan is gone (it grew with total repo size and was mostly
  // thrown away: the consumer joins on the source node, so a fact whose source
  // wasn't pulled was invisible; the FK drop discarded it anyway). Reading only
  // facts SOURCED from the pulled node ids is the same kept-set — at this
  // point the scratch's nodes are exactly `insertedIds`, and every possible
  // endpoint is present, so write-on-arrival is safe here too.
  const edgeSink = (edges: Edge[]): void => {
    queries.insertEdges(edges.filter(isCurrent));
    pulledEdges += edges.length;
  };
  await streamFan('overrides', [...insertedIds],
    (c) => store.streamVerifiedOverridesBySourceIds(c, edgeSink));

  const hydrateMs = Date.now() - tStart;
  sampleRss();
  if (VERBOSE) {
    for (const t of timings) {
      process.stderr.write(
        `[hydrate-timing] ${t.name.padEnd(14)} ${String(t.ms).padStart(7)}ms  ` +
        `(${t.keys} keys / ${t.chunks} chunk(s) / ${t.rows} rows)  ` +
        `queue=${t.queueMs}ms proc=${t.procMs}ms\n`,
      );
    }
    process.stderr.write(
      `[hydrate-timing] ${'TOTAL'.padEnd(14)} ${String(hydrateMs).padStart(7)}ms  ` +
      `(concurrency=${CONCURRENCY}, chunk=${CHUNK}; ${pulledNodes} nodes, ${pulledEdges} edges, ${pulledRefs} refs)  ` +
      `rssPeak=${Math.round(rssPeak / 1024 / 1024)}MB\n`,
    );
  }

  return {
    inventory: inventory.length, changed, removed, rescipped, retryNames: [...defined],
    pulledNodes, pulledEdges, pulledRefs, hydrateMs,
  };
}


/**
 * Stateless pre-push completion (the level-2 Omni oracle's partial-bundle
 * finding): sync's re-binding marks UNCHANGED files dirty, and the push
 * replaces a dirty file's remote rows with its local bundle — but a hydrated
 * scratch only holds the subset of that file's rows the sync needed, so the
 * replace would clobber the rest. Pull the dirty files' full node + sourced-
 * edge rows from the remote first, EXCLUDING the exact edge identities the
 * re-binding deleted (pulling those back would resurrect the stale winners).
 * The edges into those files are pulled as well, because the push deletes and
 * restores them, and so are the nodes at the far end, because the scratch only
 * keeps an edge if it holds both nodes. The files' retry rows come along,
 * minus those this sync resolved.
 *
 * The reads are independent and chunkable (single positive IN), so they run
 * concurrently under the same shared budget.
 */
export async function hydrateDirtyFilesForPush(opts: {
  queries: QueryBuilder;
  store: SpannerStore;
  /** Files this sync re-extracted. */
  changedFiles?: readonly string[];
  /** Files the hydrate already pulled whole. */
  wholeFiles?: readonly string[];
}): Promise<number> {
  const { queries, store } = opts;
  const changedFiles = new Set(opts.changedFiles ?? []);
  let files: string[] = [];
  let deleted: Array<{ source: string; target: string; kind: string; line: number | null; col: number | null }> = [];
  try {
    files = JSON.parse(queries.getMetadata('push_dirty_files') ?? '[]') as string[];
    deleted = JSON.parse(queries.getMetadata('push_dirty_deleted') ?? '[]') as typeof deleted;
  } catch { /* nothing recorded */ }
  const whole = new Set(opts.wholeFiles ?? []);
  files = files.filter((f) => !whole.has(f));
  if (files.length === 0) return 0;

  const CONCURRENCY = envInt('SPANNERCG_HYDRATE_READ_CONCURRENCY', 8, 1, 64);
  const CHUNK = envInt('SPANNERCG_HYDRATE_CHUNK', 2000, 1, 100_000);
  const sem = new Semaphore(CONCURRENCY);
  const fanFlat = async <R>(keys: readonly string[], fn: (c: string[]) => Promise<R[]>): Promise<R[]> => {
    const parts = await Promise.all(chunk(keys, CHUNK).map((c) => sem.run(() => fn(c))));
    return parts.flat();
  };

  const [nodes, edgesRaw, incomingRaw, refs] = await Promise.all([
    fanFlat(files, (c) => store.getNodesByFilePaths(c)),
    fanFlat(files, (c) => store.getEdgesBySourceFiles(c)),
    fanFlat(files, (c) => store.getIncomingEdgesForFiles(c)),
    fanFlat(files, (c) => store.getUnresolvedRefsByFiles(c)),
  ]);

  const fresh = nodes.filter((n) => !queries.getNodeById(n.id));
  if (fresh.length > 0) queries.insertNodes(fresh);
  const stale = new Set(deleted.map((d) => `${d.source}|${d.target}|${d.kind}|${d.line ?? ''}|${d.col ?? ''}`));
  // The push also deletes the edges INTO these files, and restores them from
  // the scratch. Edges out of changed files are left out: the scratch already
  // holds the current ones.
  const edges = [
    ...edgesRaw,
    ...incomingRaw
      .filter((e) => !changedFiles.has(e.sourceFilePath))
      .map(({ targetName: _n, targetKind: _k, sourceFilePath: _f, ...e }) => e),
  ].filter((e) => !stale.has(`${e.source}|${e.target}|${e.kind}|${e.line ?? ''}|${e.column ?? ''}`));
  // Nodes of files that are gone or were re-extracted by this sync are not
  // pulled back: the scratch already holds the current version of those.
  const missing = [...new Set(edges.flatMap((e) => [e.source, e.target]))].filter((id) => !queries.getNodeById(id));
  const endpoints = await fanFlat(missing, async (c) => [...(await store.getNodesByIds(c)).values()]);
  queries.insertNodes(endpoints.filter((n) =>
    queries.getFileByPath(n.filePath) !== null && !changedFiles.has(n.filePath)
  ));
  queries.insertEdges(edges); // identity OR IGNORE: locally re-created rows win

  refs.sort((a, b) => Number(a.seq ?? 0) - Number(b.seq ?? 0));
  for (const r of refs) {
    const from = r.from_node_id as string;
    if (queries.holdsReference(from, r.reference_name as string, Number(r.line), Number(r.col))) continue;
    if (!queries.getNodeById(from)) continue;
    queries.insertFailedRefRow(r as Parameters<QueryBuilder['insertFailedRefRow']>[0]);
  }
  return files.length;
}

export type { UnresolvedReference };
