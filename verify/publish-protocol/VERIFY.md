# The publish protocol

Several people, or CI, can run `symbolspan index` or `sync` for one repo at the same time. Each run claims the repo in
the registry database, then deletes and uploads rows in the graph database. A run can crash, fail, or sleep at any
point. This folder checks the promise that readers rely on: **when the newest run is recorded as `DONE`, the shared
graph holds exactly the commit that the registry names.** When that breaks, `explore` and the MCP tools answer from a
graph with missing or foreign code, and nothing reports it.

This is a bounded model check, tied to the code by logs of real runs. It is not a proof for every size.

## Status

The code keeps the promise through crashes, errors, retries, runs that go silent for longer than the TTL and then
wake up, different versions of Symbolspan on one database, and `sync --no-local-state` as CI runs it. There is no open
finding.

## Covered code

```
covered:
  - src/index.ts b4cbb4008931
    > const regStore = await RegistryStore.openOrCreate(regCfg);
    > const priorSha = await regStore.getRepoHeadSha(regCfg.repoId);
    > const claim = await ledger.claim({
    > let fenced = await this.spannerStore.casMetadata(fenceKey
    > ledger.fastForwardEpoch(handle, target)
    > liftFence = this.spannerStore.fenceWrites(fenceKey
    > const fenceCheck = async (): Promise<void> => {
    > const diff = await computePushDiff(raw, this.queries, this.spannerStore);
    > ledger.persistPlannedFiles(handle, [...diff.allChanged, ...diff.removed])
    > ledger.transition(handle, 'PENDING', 'PUSH_GRAPH'
    > const result = await pushGraphToSpanner({
    > const healPaths = claim.plannedHeal;
    > await this.spannerStore.deleteFiles(healPaths);
    > ledger.transition(handle, 'PUSH_GRAPH', 'PUSH_REGISTRY')
    > const committed = await ledger.commitPoint(handle
    > await ledger.fail(handle, { stage, message: msg })
  - src/bin/codegraph.ts 78cd9c7c5eee
    > const push = async (hydratedAt?: number): Promise<boolean> => {
    > const indexAndPush = async (): Promise<void> => {
    > const hydratedAt = await readRestingEpoch(projectPath);
    > else h = await hydrateScratchFromRemote({
    > const synced = await eCg.sync({ scipIndexPath });
    > if (!(await push(hydratedAt ?? undefined))) await indexAndPush();
  - src/db/resting-graph.ts bd9207853772
    > export async function readRestingEpoch(
    > return await new JobLedger(registry).restingEpoch(cfg.repoId);
  - src/db/spanner-hydrate.ts 28a1cecb94ab
    > const inventory = await sem.run(() => store.getAllFiles());
    > const version = pushVersion(publishLevel(
    > if (hash !== f.contentHash) changed.push(f.path);
    > else if ((f.extractorVersion ?? '') !== version) {
    > const pIncoming = affected.length > 0
    > const added = onDisk.filter((p) => !inventoryPaths.has(p));
    > const pCandidates = referenced.size > 0
  - src/db/spanner-push.ts 7ea6a2c912ee
    > export function pushVersion(level: PrivateLevel): string {
    > return extractorVersion() + PRIVATE_VERSION_SUFFIX[level];
  - src/db/spanner-push.ts 1cc29db80fee
    > export function computeFingerprint(
    > .update(ver ?? '').update('\0')
    > .digest('hex');
  - src/registry/job-ledger.ts 51179c508dba
    > async restingEpoch(repoId: string): Promise<number | null> {
    > Number(row.epoch) === Number(row.done) ? Number(row.epoch) : null;
  - src/registry/job-ledger.ts 5d356d7bc890
    > async claim(opts: {
    > opts.checkedHead !== repo.head_sha
    > const fresh = active!.age_ms !== null
    > opts.hydratedAt !== Number(repo.writer_epoch)
    > const plannedHeal = (planRows
    > const epoch = Number(repo.writer_epoch) + 1;
    > private async predicated(
    > async fastForwardEpoch(
    > async transition(
    > async persistPlannedFiles(
    > async fail(
    > async commitPoint(
    > detail: opts.targetSha ?? null,
  - src/db/spanner-push.ts f1dc8e70abc3
    > export async function pushGraphToSpanner(opts: {
    > const hasRemoteData =
    > await store.deleteFiles(toDelete);
    > await pushFileSlabs(raw, store, myChanged
    > edgesRestored = await restoreIncomingEdges(
    > await stampMetadata(store, queries, projectRoot, [...allChanged, ...removed]
  - src/db/spanner-push.ts b23b3f2f994d
    > export async function computePushDiff(
    > const removed = remote.filter(
    > if (beforeSlab) await beforeSlab();
    > await store.storeFileBundles(slab);
  - src/db/spanner-push.ts 7ea0aa328980
    > export async function restoreIncomingEdges(
    > if (totalFiles > 0 && changedSet.size >= totalFiles) return 0;
    > if (changedSet.has(r.source_file_path as string)) continue;
    > await store.insertEdges(incoming)
  - src/db/spanner-push.ts 9dda03223644
    > export async function stampMetadata(
    > if (head) await store.setMetadata('indexed_commit_sha', head);
  - src/db/spanner-store.ts 70f5ff972d85
    > async casMetadata(
    > if (!allow(current)) {
    > await txn.commit();
  - src/db/spanner-store.ts cb1b8ade48dc
    > fenceWrites(key: string, holder: string): () => void {
    > async setMetadata(
    > return this.batchWrite([this.group(
  - src/db/spanner-store.ts 3326fd796ac4
    > private async batchWrite(
    > const { fence } = this;
    > if (this.db.batchWriteFenced) return this.db.batchWriteFenced(reqGroups, fence);
    > return batchWriteInTransactions(this.db, reqGroups, {
  - src/db/write-fence.ts 8c85868d9f49
    > export function batchWriteInTransactions<
    > if (!holdsFence(fence, rows)) {
    > await txn.commit();
    > if (!written) throw new WriterFencedError();
  - src/db/spanner-store.ts 1a26812933c5
    > async storeFileBundles(
    > await this.batchWrite(stage1);
    > await this.batchWrite(stage2);
    > await this.batchWrite(stage3);
  - src/db/spanner-store.ts 92b8b4f56c7c
    > async deleteFiles(filePaths: string[]): Promise<void> {
    > 'SELECT id FROM nodes WHERE file_path IN UNNEST(@paths)',
    > const crossFile = incoming.filter(
    > if (dataStage.length > 0) await this.batchWrite(dataStage);
    > g.deleteRows('files', [p])
  - src/db/yugabyte/client.ts 8f47645131fb
    > async runTransactionAsync<T>(
    > BEGIN ISOLATION LEVEL SERIALIZABLE
    > maybeCommitted = txn.committing && !idempotent;
    > await backoff(attempt);
  - src/db/yugabyte/client.ts 985102df57e7
    > private writeGroups(
    > BEGIN ISOLATION LEVEL READ COMMITTED
    > if (fence && !(await lockFence(client, fence))) {
    > throw failure; // the caller retries every unacknowledged group
```

## Why this target

Closest tests: `__tests__/registry-failure-matrix-omni.test.ts` kills or freezes a real run at six points and checks
that the next run converges. Its three files have no edges between them, its frozen run stops right before a fence
check, and its failed run fails only after the graph is complete. So it did not reach: a failed run that had already
removed edges between files, two crashes in a row, a successor on another commit, or a run that sleeps in the middle
of a slab.
`Takeover plannedHeal restores incoming cross-file edges` in `__tests__/batchwrite-recovery-omni.test.ts` does have
such edges, for one crash.
For CI-style syncs, `__tests__/stateless-writer-omni.test.ts` compares the graph after one sync with a full index. It
never lets a run stop halfway before the sync, or another run publish while the sync prepares.

## The model

`PublishProtocol.tla`: three runs, two commits, three files. `a` is edited by the second commit, `b` stays the same and
calls `a`, and `c` is added or removed by the second commit. Commit 1 was published by version 1 of Symbolspan.

`PublishUpgrades.tla` is the same model with two runs that can each be version 1 or 2, and either have a local graph or be a
`sync --no-local-state`. For such a sync the model keeps which files its scratch folder holds whole (`whole`), which it
holds in part (`held`), and which edges it knows (`knows`). It is a spec of its own because three runs of four kinds take
too long; a longer check of those is under "Run the check".

One step is one transaction in the database, or all the
requests of one stage for one file. A crash inside a stage leaves some rows of a file, which no rule can tell from
none, because its receipt (the row in `files`) is missing either way.

| Action | Code |
|---|---|
| `Begin` | `readRestingEpoch` in `sync` of `src/bin/codegraph.ts`: at null it indexes the whole checkout |
| `Inventory`, `Pull` | `hydrateScratchFromRemote`: `getAllFiles`, then the other reads, and `sync` on the scratch |
| `IndexAll` | `claim` answers `graph-moved`, and `indexAndPush` starts over with the whole checkout |
| `ReadHead`, `ReadHeadAgain` | `getRepoHeadSha` and `git merge-base --is-ancestor` in `pushToSpanner` |
| `Claim`, `ClaimRefused` | `JobLedger.claim`, one transaction |
| `TakeFence`, `ReadFence`, `FastForward`, `Refence` | the two `casMetadata` calls and `fastForwardEpoch` in `pushToSpanner` |
| `Diff`, `Plan`, `ToPushGraph` | `computePushDiff`, `persistPlannedFiles`, `transition` |
| `DeleteRead`, `DeleteIncoming`, `DeleteNodes`, `DeleteReceipt` | `deleteFiles`, with `filterPathsWithRemoteNodes` before it |
| `Guard` | `beforeSlab` in `pushFileSlabs`, which is `fenceCheck` in `pushToSpanner` |
| `UploadNodes`, `UploadEdges`, `UploadReceipt` | stages 1, 2, 3 of `storeFileBundles` |
| `MayWrite`, in every step that writes to the graph | `fenceWrites`: the fence is read in the transaction of the write |
| `Restore`, `Stamp` | `restoreIncomingEdges`, and the `indexed_commit_sha` write of `stampMetadata` |
| `HealGuard` | "Takeover healing" in `pushToSpanner`; the delete, upload and restore steps then run again |
| `ToPushRegistry`, `Commit`, `CommitRefused` | `transition`, `commitPoint` |
| `Error`, `Stopped` | the `catch` of `pushToSpanner`, which calls `JobLedger.fail`: after an outside error, or after the code's own refusal |
| `Crash` | the process dies, before any step |
| `Expire` | `heartbeat_at` is older than the TTL, of a dead run or of a live one that sleeps |

Constants: `MaxCrashes`, `MaxErrors`, `MaxFreezes` and `MaxTrouble` bound what goes wrong, one by one and together.
`StaleFence` is a fence left in the graph by a purged registry, or 0 for a registry that knows the run of commit 1. `Kinds` is what a run can
be. `View` leaves out memory that no later step reads, so that TLC takes such states as one. `Faults` is `{}` for the code as it is.

## Rules

| Rule | Promise | Harm when it breaks |
|---|---|---|
| `OneWriter` | At most one job of a repo is unfinished. | Two runs both believe that they own the repo. |
| `OnlyStaleIsTakenOver` | Only a run that went silent past the TTL loses the repo. | Two healthy runs stop each other. |
| `OneFenceHolder` | No two jobs have the same epoch. | The fence cannot tell an old run from the new one. |
| `HeadNeverMovesBack` | A commit never replaces a newer one. | The shared graph silently goes back. |
| `PublishedIsComplete` | When the newest claim is `DONE`, nodes, receipts and edges are exactly those of `head_sha`. | Answers miss code, or show code of another commit. |
| `OneVersion` | Then every file was written by the version of that run (`PublishUpgrades` only). | Rows of two versions of the extractor mix. |
| `StampIsHead` | Then `indexed_commit_sha` is that commit too. | Status shows the wrong commit. |

## Findings

None open. Fixed, with a test each in `replay.test.ts`:

1. **A run that woke up wrote over the newer one.** The fence was read before a slab, and the writes were separate
   transactions after it. `deleteFiles` and `restoreIncomingEdges` on the push path had no check at all. A laptop that
   slept past the TTL (5 minutes) while someone else published was enough.
2. **The same for the stamp.** `stampMetadata` had no check.
3. A retry after a failed run left out edges.
4. A crash right after a takeover lost the list of files to heal.
5. Rows stayed of a file that only the crashed run had.
6. A claim just after another run's commit moved the repo back.
7. **The first CI-style sync after an upgrade dropped symbols.** The upload replaces files that another version wrote, and
   the scratch held only part of them. Fixed in 0.1.23 (`hydrateScratchFromRemote` extracts them again).
8. **A CI-style sync after a run that stopped halfway dropped symbols.** It had to heal files that it did not hold, or
   whose incoming edges were gone already, and reported success. An ordinary CI failure and its retry were enough.
9. **The same when another run published between the reads and the claim** of a CI-style sync.

The fix of 1 and 2: from the moment a run holds the fence, `SpannerStore.fenceWrites` makes every write to the graph read
the fence in its own transaction and lock that row. A takeover changes the row, so a write lands before the takeover, where
the newer run sees it, or not at all. `Guard` is still there, but only to stop early.

The fix of 8 and 9: a CI-style sync reads the epoch before it reads the graph, and works from a part of it only when the
newest run ended as `DONE`. The claim refuses when the epoch moved since. Then the sync indexes the whole checkout. The price is a full
index after a failed run, or when two CI runs overlap.

The price of 3 to 5: a retry after a failed run deletes and uploads every file of that run's plan again, as a takeover
after a crash does. For a failed first upload of a very large repo, that is the whole repo.

## Run the check

The skills `tla-check` and `maintain-formal-verification`, and the script `drift.sh` in the latter, come from the
`formal-proofs` plugin (used: 0.5.14). `tla-check` needs only Java. Run `drift.sh` from the repo root.

A pass on a model that nobody updated says nothing about a change to the covered code. Run `drift.sh` first.

| What | Spec | Config | Expected |
|---|---|---|---|
| Three runs of one version | `PublishProtocol.tla` | `PublishProtocol.cfg` | exit 0, 512,971 distinct states, about 20 seconds on 4 cores |
| Versions and CI-style syncs | `PublishUpgrades.tla` | `PublishUpgrades.cfg` | exit 0, 552,171 distinct states, about 20 seconds |

`.github/workflows/formal-proofs.yml` runs `drift.sh`, both specs and every fault below on each pull request. It does not run
the replay, which needs a database.

Replay and logs, with a YugabyteDB (Docker) and Node 22 or later:

```sh
npm ci
scripts/ci/yugabyte-start.sh 2025.2.9.1-b3
TRACE_DIR=/tmp/publish-logs SYMBOLSPAN_YUGABYTE_ENDPOINT=localhost:5433 \
  npx vitest run -c verify/publish-protocol/vitest.config.ts --root .
npx tsc -p verify/publish-protocol
```

A pass prints `Tests  16 passed (16)`, in about 2 minutes.
`RANDOM_RUNS` sets the number of random schedules (12). It is not part of `npm test` or CI.
Vitest writes its cache into `node_modules/.vite`, also through a link from a scratch copy. That is harmless; run `npm ci` in
the copy to avoid it.

Then check the logs with the trace check of `tla-check`:

| Trace spec | Folder of logs | Config | Expected |
|---|---|---|---|
| `PublishProtocolTrace.tla` | `$TRACE_DIR/plain` | `PublishProtocolTrace.cfg` | exit 0, 54 logs (fewer when a replay test fails, which saves no log) |
| `PublishProtocolTrace.tla` | `$TRACE_DIR/stale-fence` | `PublishProtocolTraceStaleFence.cfg` | exit 0, 1 log |

### The replay harness

It wraps methods of the real classes, private ones too: `restingEpoch`, `getRepoHeadSha`, `claim`, `fastForwardEpoch`,
`persistPlannedFiles`, `transition`, `commitPoint`, `fail`, `casMetadata`, `getMetadata`, `getAllFiles`, `deleteFiles`,
`storeFileBundles`, `insertEdges`, `q`, `batchWrite` and `setMetadata`. Each step waits until the test lets it go. It
stops with an error on a write that the model has no step for. A crash is a run whose next step never comes. Settings that
it changes: one file to a slab, and a TTL of an hour, so no heartbeat fires; it makes a job stale by setting
`heartbeat_at` back. All runs execute this build: for a run of version 1 the harness swaps the two names in
`extractor_version` as it reads and writes them. `syncWithoutLocalState` repeats the steps of `sync` in
`src/bin/codegraph.ts`, which cannot be called from a test, so change both together. After each step it compares nodes, receipts and their version, the edge, stamp, fence, head, epoch and job
state of the database with the model.

## Faults: the check can fail

Each is a name for `Faults`, and must break its rule:

| Fault | What it breaks in the code | Rule | Config |
|---|---|---|---|
| `noExclusion` | `claim` ignores a fresh heartbeat | `OnlyStaleIsTakenOver` | `PublishProtocol.cfg` |
| `noRestore` | edges into re-uploaded files are not restored | `PublishedIsComplete` | `PublishProtocol.cfg` |
| `noHeal` | a run heals nothing | `PublishedIsComplete` | `PublishProtocol.cfg` |
| `healActiveOnly` | only the plan of the job taken over is healed, and only files that the run has | `PublishedIsComplete` | `PublishProtocol.cfg` |
| `staleHeadCheck` | `claim` does not compare `head_sha` with the one that was checked | `HeadNeverMovesBack` | `PublishProtocol.cfg` |
| `unfencedWrites` | writes to the graph do not check the fence, as before the fix of 1 and 2 | `PublishedIsComplete`, `StampIsHead` | `PublishProtocol.cfg` |
| `noPredicate` | ledger writes do not check the epoch | `OneWriter` | `PublishProtocol.cfg` |
| `partialUpgrade` | a CI-style sync does not extract files of another version again, as in 0.1.22 | `PublishedIsComplete` | `PublishUpgrades.cfg` |
| `graphMayMove` | a CI-style sync works from a part of the graph after an unfinished run, or after another one published, as in 0.1.23 | `PublishedIsComplete` | `PublishUpgrades.cfg` |
| `sameEpoch` | a claim does not raise the epoch | `OneFenceHolder` | `PublishProtocol.cfg` |

`CommitRefused` and `AllEnded` run but lead to no new state. In `PublishProtocol.cfg`, `Begin`, `Inventory`, `Pull`,
`ReadHeadAgain` and `IndexAll` never run: they belong to CI-style syncs. In `PublishUpgrades.cfg`, `FastForward` and
`Refence` never run, because no registry was purged there.

## After a change to the covered code

This is for a change that has not landed. For one that landed without this, use `maintain-formal-verification`.

1. Run `drift.sh`. It names each stretch that changed.
2. Read the change against the action table. Update the model, the harness and this record where a step was added, moved,
   split or removed. A rule that names steps must name a new one too.
3. Run the config, the replay and the trace check. The trace check fails when the code takes steps
   that the model does not have.
4. When a rule breaks, replay its path in `replay.test.ts`. If the database ends in the state that the model
   shows, the code has a bug. If not, the model is wrong.
5. When every rule holds, run the faults of the rules that the change touches.
6. Only then run `drift.sh --sync verify/publish-protocol/VERIFY.md`.

- A change that alters nothing here, such as a rename, needs step 2 as a read, the new text of each cited line that it
  reworded, the replay with its trace check, and then the sync.
- When the change has a bug, the updated model stays with that change, and nobody syncs. Say so under Status there, with
  the rule that breaks. Its replay test asserts the broken state that the database ends in, and the cited lines follow the
  changed code. TLC stops at the first broken rule: check the others with a copy of the config that leaves it out. Leave the expected results of this record as they are.
- `drift.sh` names only the first cited line that is missing in a stretch. After you replace it, run the script again.
- When the change fixes a finding, move its rule into `PublishProtocol.cfg`, make the fixed behavior the only one in the model,
  turn its test around, and take it off the list above.

## Known weaknesses

- A run that froze inside a transaction keeps its lock on the fence, and a takeover waits for it. YugabyteDB ends such a
  transaction after 60 seconds (`idle_in_transaction_session_timeout` in `openPool`), and Spanner Omni 2026.r5 did after
  about 15 seconds. Both are measured, with a process stopped right before its commit, and not part of the model.
- Only runs of 0.1.22 or later are fenced, and only runs after 0.1.23 have the fixes of 8 and 9. In the model all versions
  follow the protocol of this code. An older version that publishes the same repo can still do the damage that its version did.

## Not covered

- More than two runs when versions or CI-style syncs are involved, more than three runs otherwise, more than two troubles in one history, more than two commits, more than one caller edge.
- Symbol tables of the registry (`pushRegistry`). They are written per file with their receipt, and each transaction checks
  the repo's `writer_epoch`. `__tests__/frozen-run-omni.test.ts` freezes a run there.
- Pushes without a registry (`pushGraphToSpanner` alone, `pushGraphToSpannerAuto`): they have no claim at all.
- Private mode (`src/private-mode.ts`). It changes what the rows of a file hold, not which rows are written or in what
  order. The level is part of the version in the receipt, so a change of level is a change of every file. A run records
  the level right after it takes the fence, with a fenced write; the model has no step for it.
- What rows an extractor version writes. The model takes a file of another version as one that must be written again.
- In a CI-style sync: files whose edges the sync binds again (`hydrateDirtyFilesForPush`) and new SCIP documents.
  `__tests__/stateless-writer-omni.test.ts` covers both without other runs.
- `claim` when its answer is lost and it adopts its own claim: it then returns no files to heal.
- `drop-repo` during a run, stored source bodies, the local list of files whose edges changed (`push_dirty_files`).
- That a run which keeps going does end. No rule here is about "eventually".
- Assumed of YugabyteDB: serializable transactions are atomic and in one order; a batch that lost its connection is
  committed whole or not at all, and before its retry touches the same rows.
- Heartbeats are not steps of the model: a job that went stale stays open to a takeover, which allows more than the code
  does. A run that notices its own silence stops itself, which the model counts as an `Error` that may or may not come.

No tool checked the claim that more files or runs add nothing new. The reason to expect it: files are independent except
for edges between two files, which `a` and `b` show, and each finding needs at most three runs.
