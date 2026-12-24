# The publish protocol

Several people, or CI, can run `spannercg index` or `sync` for one repo at the same time. Each run claims the repo in
the registry database, then deletes and uploads rows in the graph database. A run can crash, fail, or sleep at any
point. This folder checks the promise that readers rely on: **when the newest run is recorded as `DONE`, the shared
graph holds exactly the commit that the registry names.** When that breaks, `explore` and the MCP tools answer from a
graph with missing or foreign code, and nothing reports it.

This is a bounded model check, tied to the code by logs of real runs. It is not a proof for every size.

## Status

The code breaks the promise in six ways, listed under [Findings](#findings). `PublishProtocol.cfg` holds what the code
keeps today, and passes. `PublishProtocolFixed.cfg` shows that the full promise holds once all three fixes are in.

## Covered code

```
covered:
  - src/index.ts 56e65426ca9c
    > const regStore = await RegistryStore.openOrCreate(regCfg);
    > const priorSha = await regStore.getRepoHeadSha(regCfg.repoId);
    > const claim = await ledger.claim({
    > let fenced = await this.spannerStore.casMetadata(fenceKey
    > ledger.fastForwardEpoch(handle, target)
    > const fenceCheck = async (): Promise<void> => {
    > const diff = await computePushDiff(raw, this.queries, this.spannerStore);
    > ledger.persistPlannedFiles(handle, diff.allChanged)
    > ledger.transition(handle, 'PENDING', 'PUSH_GRAPH'
    > const result = await pushGraphToSpanner({
    > const healPaths = claim.plannedHeal.filter(
    > await this.spannerStore.deleteFiles(healPaths);
    > ledger.transition(handle, 'PUSH_GRAPH', 'PUSH_REGISTRY')
    > const committed = await ledger.commitPoint(handle
    > await ledger.fail(handle, { stage, message: msg })
  - src/registry/job-ledger.ts 1d963372631e
    > async claim(opts: {
    > const fresh = active!.age_ms !== null
    > plannedHeal = (planRows
    > const epoch = Number(repo.writer_epoch) + 1;
    > private async predicated(
    > async fastForwardEpoch(
    > async transition(
    > async persistPlannedFiles(
    > async fail(
    > async commitPoint(
    > detail: opts.targetSha ?? null,
  - src/db/spanner-push.ts eef225fc9b7a
    > export async function pushGraphToSpanner(opts: {
    > const hasRemoteData =
    > await store.deleteFiles(toDelete);
    > await pushFileSlabs(raw, store, myChanged
    > edgesRestored = await restoreIncomingEdges(
    > await stampMetadata(store, queries, projectRoot, [...allChanged, ...removed]
  - src/db/spanner-push.ts 7ff516a1860a
    > export async function computePushDiff(
    > const removed = remote.filter(
    > if (beforeSlab) await beforeSlab();
    > await store.storeFileBundles(slab);
  - src/db/spanner-push.ts 5f708579e428
    > export async function restoreIncomingEdges(
    > if (totalFiles > 0 && changedSet.size >= totalFiles) return 0;
    > if (changedSet.has(r.source_file_path as string)) continue;
    > await store.insertEdges(incoming)
  - src/db/spanner-push.ts 301af07c23f4
    > export async function stampMetadata(
    > if (head) await store.setMetadata('indexed_commit_sha', head);
  - src/db/spanner-store.ts 70f5ff972d85
    > async casMetadata(
    > if (!allow(current)) {
    > await txn.commit();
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
  - src/db/yugabyte/client.ts 0e5a9ad2aab0
    > batchWriteAtLeastOnce(groups: SpannerMutationGroup[])
    > BEGIN ISOLATION LEVEL READ COMMITTED
    > throw failure; // the caller retries every unacknowledged group
```

## Why this target

Closest tests: `__tests__/registry-failure-matrix-omni.test.ts` kills or freezes a real run at six points and checks
that the next run converges. Its three files have no edges between them, its frozen run stops right before a fence
check, and its failed run fails only after the graph is complete. So it does not reach: a failed run that had already
removed edges between files, two crashes in a row, a successor on another commit, or a run that sleeps in the middle
of a slab.
`Takeover plannedHeal restores incoming cross-file edges` in `__tests__/batchwrite-recovery-omni.test.ts` does have
such edges, for one crash.

## The model

`PublishProtocol.tla`: three runs, two commits, three files. `a` is edited by the second commit, `b` stays the same and
calls `a`, and `c` is added or removed by the second commit. One step is one transaction in the database, or all the
requests of one stage for one file. A crash inside a stage leaves some rows of a file, which no rule can tell from
none, because its receipt (the row in `files`) is missing either way.

| Action | Code |
|---|---|
| `ReadHead` | `getRepoHeadSha` and `git merge-base --is-ancestor` in `pushToSpanner` |
| `Claim`, `ClaimRefused` | `JobLedger.claim`, one transaction |
| `TakeFence`, `ReadFence`, `FastForward`, `Refence` | the two `casMetadata` calls and `fastForwardEpoch` in `pushToSpanner` |
| `Diff`, `Plan`, `ToPushGraph` | `computePushDiff`, `persistPlannedFiles`, `transition` |
| `DeleteRead`, `DeleteIncoming`, `DeleteNodes`, `DeleteReceipt` | `deleteFiles`, with `filterPathsWithRemoteNodes` before it |
| `Guard` | `beforeSlab` in `pushFileSlabs`, which is `fenceCheck` in `pushToSpanner` |
| `UploadNodes`, `UploadEdges`, `UploadReceipt` | stages 1, 2, 3 of `storeFileBundles` |
| `Restore`, `Stamp` | `restoreIncomingEdges`, and the `indexed_commit_sha` write of `stampMetadata` |
| `HealGuard` | "Takeover healing" in `pushToSpanner`; the delete, upload and restore steps then run again |
| `ToPushRegistry`, `Commit`, `CommitRefused` | `transition`, `commitPoint` |
| `Error`, `Stopped` | the `catch` of `pushToSpanner`, which calls `JobLedger.fail`: after an outside error, or after the code's own refusal |
| `Crash` | the process dies, before any step |
| `Expire` | `heartbeat_at` is older than the TTL, of a dead run or of a live one that sleeps |

Constants: `MaxCrashes`, `MaxErrors`, `MaxFreezes` and `MaxTrouble` bound what goes wrong, one by one and together.
`StaleFence` is a fence left in the graph by a purged registry. `Fixes` and `Faults` are `{}` for the code as it is.

## Rules

| Rule | Promise | Harm when it breaks | Today |
|---|---|---|---|
| `OneWriter` | At most one job of a repo is unfinished. | Two runs both believe that they own the repo. | holds |
| `OneFenceHolder` | No two jobs have the same epoch. | The fence cannot tell an old run from the new one. | holds |
| `AtMostOneLateSlab` | A run that lost the repo finishes at most the slab that it was in. | An old run keeps overwriting the new one. | holds |
| `CompleteWhenUndisturbed` | With no crash, error or freeze, a `DONE` run leaves exactly its commit and stamp. | Ordinary use damages the graph. | holds |
| `CompleteAfterOneCrash` | The same after one crash, when every run is on one commit. | One crash damages the graph. | holds |
| `PublishedIsComplete` | When the newest claim is `DONE`, nodes, receipts and edges are exactly those of `head_sha`. | Answers miss code, or show code of another commit. | **breaks** |
| `StampIsHead` | Then `indexed_commit_sha` is that commit too. | Status shows the wrong commit. | **breaks** |
| `HeadNeverMovesBack` | A commit never replaces a newer one. | The shared graph silently goes back. | **breaks** |

## Findings

Each has a config in `findings/` that shows the shortest path, and a test in `replay.test.ts` that does the same steps
with the real code on a real YugabyteDB. Everything but the driver is shared with Spanner, so the Spanner backend has
the same steps; that was read, not run.

1. **`FailedRetry`: a retry after a failed run leaves out edges for good.** Run 1 deletes the edges from unchanged
   files into an edited file and uploads that file with its receipt. Then its connection fails, and `fail()` clears
   `active_job_id`. Run 2 sees a matching receipt, and gets no list of files to heal because the job is not
   active. It ends as `DONE`, and callers in unchanged files are missing until the edited file changes again. No crash is needed.
2. **`TwoCrashes`: a crash right after a takeover loses the list of files to heal.** `claim` returns only the
   plan of the job that it takes over, and run 2 died before it wrote or healed anything.
3. **`OtherBranch`: rows of a file that only the crashed run had stay for good.** The next run is on a commit without
   that file. `healPaths` skips files that the run does not have, and the diff cannot see them without a receipt.
   The other way round, a file that the crashed run was removing is not in the plan at all.
4. **`FrozenRun`: a run that wakes up writes over the newer one.** The fence is read before a slab, and the writes are
   separate transactions after it. `deleteFiles` and `restoreIncomingEdges` on the push path have no check. A laptop
   that sleeps past the TTL (5 minutes) is enough. A slab is up to 2,000 files.
5. **`FrozenStamp`: the same for the stamp.** `stampMetadata` has no check. `stampMetadataAtomic` exists for this, and
   only a test calls it.
6. **`HeadBack`: a claim just after another run commits moves the repo back.** The ancestor check reads `head_sha`
   before the claim, and `claim` does not compare it again. The gap is a few milliseconds long.

Fixes:

| Name in `Fixes` | What it does | Closes | Shown on |
|---|---|---|---|
| `healAll` | `claim` returns the planned files of every job since the last `DONE`; the plan holds removed files too; healing deletes files that the run lacks | 1, 2, 3 | `patches/fix-heal-all.patch`, on the real code |
| `headInClaim` | `claim` refuses when `head_sha` is not the one that was checked | 6 | `patches/fix-head-in-claim.patch`, on the real code, after the first patch |
| `fencedWrites` | every write to the graph checks the fence in its own transaction | 4, 5 | the model only; it changes the driver and every write path |

`healAll` has a price: a retry after a failed run deletes and uploads every file of that run's plan again, as a takeover
after a crash does today. For a failed first upload of a very large repo, that is the whole repo.

## Run the check

The skills `tla-check` and `maintain-formal-verification`, and the script `drift.sh` in the latter, come from the
`formal-proofs` plugin (used: 0.5.11). `tla-check` needs only Java. Run `drift.sh` from the repo root.

A pass on a model that nobody updated says nothing about a change to the covered code. Run `drift.sh` first.

| What | Spec | Config | Expected |
|---|---|---|---|
| What the code keeps | `PublishProtocol.tla` | `PublishProtocol.cfg` | exit 0, 3,992,094 distinct states, about 1 minute on 4 cores |
| The promise, with all fixes | `PublishProtocol.tla` | `PublishProtocolFixed.cfg` | exit 0, 1,922,018 distinct states, under 1 minute |
| Each finding | `PublishProtocol.tla` | `findings/<name>.cfg` | exit 12 on the one rule in the config, seconds |

Replay and logs, with a YugabyteDB (Docker) and Node 22 or later:

```sh
npm ci
scripts/ci/yugabyte-start.sh 2025.2.9.1-b3
TRACE_DIR=/tmp/publish-logs SPANNERCG_YUGABYTE_ENDPOINT=localhost:5433 \
  npx vitest run -c verify/publish-protocol/vitest.config.ts --root .
npx tsc -p verify/publish-protocol
```

A pass prints `Tests  11 passed (11)`, in about 70 seconds. The tests named `finding ...` pass **while the bug is there**.
`FIXED=FailedRetry,TwoCrashes,OtherBranch,HeadBack` makes those four ask for the rule instead, for a tree with the patches.
`RANDOM_RUNS` sets the number of random schedules (12). It is not part of `npm test` or CI.
Vitest writes its cache into `node_modules/.vite`, also through a link from a scratch copy.

Then check the logs with the trace check of `tla-check`:

| Trace spec | Folder of logs | Config | Expected |
|---|---|---|---|
| `PublishProtocolTrace.tla` | `$TRACE_DIR/plain` | `PublishProtocolTrace.cfg` | exit 0, 29 logs (fewer when a replay test fails, which saves no log) |
| `PublishProtocolTrace.tla` | `$TRACE_DIR/stale-fence` | `PublishProtocolTraceStaleFence.cfg` | exit 0, 1 log |

With the patches applied, set `Fixes = {"healAll", "headInClaim"}` in a copy of the trace config.

### The replay harness

It wraps methods of the real classes, private ones too: `getRepoHeadSha`, `claim`, `fastForwardEpoch`,
`persistPlannedFiles`, `transition`, `commitPoint`, `fail`, `casMetadata`, `getMetadata`, `getAllFiles`, `deleteFiles`,
`storeFileBundles`, `insertEdges`, `q`, `batchWrite` and `setMetadata`. Each step waits until the test lets it go. It
stops with an error on a write that the model has no step for. A crash is a run whose next step never comes. Settings that
it changes: one file to a slab, and a TTL of an hour, so no heartbeat fires; it makes a job stale by setting
`heartbeat_at` back. After each step it compares nodes, receipts, the edge, stamp, fence, head, epoch and job
state of the database with the model.

## Faults: the check can fail

Each is a name for `Faults`, and must break its rule:

| Fault | What it breaks in the code | Rule | Config |
|---|---|---|---|
| `noExclusion` | `claim` ignores a fresh heartbeat | `CompleteWhenUndisturbed` | `PublishProtocol.cfg` |
| `noRestore` | edges into re-uploaded files are not restored | `CompleteWhenUndisturbed` | `PublishProtocol.cfg` |
| `noHeal` | a takeover does not heal | `CompleteAfterOneCrash` | `PublishProtocol.cfg` |
| `noGuard` | no fence check before a slab | `AtMostOneLateSlab` | `PublishProtocol.cfg` |
| `noPredicate` | ledger writes do not check the epoch | `OneWriter` | `PublishProtocol.cfg` |
| `sameEpoch` | a claim does not raise the epoch | `OneFenceHolder` | `PublishProtocol.cfg` |

`PublishedIsComplete`, `StampIsHead` and `HeadNeverMovesBack` can fail too: each config in `findings/` leaves out the fix
that its finding needs.

Steps that never run: `FastForward` and `Refence` in `PublishProtocolFixed.cfg`, because `StaleFence` is 0 there.
`CommitRefused` and `AllEnded` run but lead to no new state.

## After a change to the covered code

This is for a change that has not landed. For one that landed without this, use `maintain-formal-verification`.

1. Run `drift.sh`. It names each stretch that changed.
2. Read the change against the action table. Update the model, the harness and this record where a step was added, moved,
   split or removed. A rule that names steps must name a new one too.
3. Run the two configs, the replay and the trace check. The trace check fails when the code takes steps
   that the model does not have.
4. When a rule breaks, replay its path in `replay.test.ts`. If the database ends in the state that the model
   shows, the code has a bug. If not, the model is wrong.
5. When every rule holds, run the faults of the rules that the change touches.
6. In a scratch copy, check that `patches/fix-heal-all.patch` and then `patches/fix-head-in-claim.patch` still apply. When
   one does not, make the same change by hand there, take it with `git diff --src-prefix=a/ --dst-prefix=b/`, and run the
   replay with `FIXED=...` on it. `drift.sh` does not look at the patches.
7. Only then run `drift.sh --sync verify/publish-protocol/VERIFY.md`.

- A change that alters nothing here, such as a rename, needs step 2 as a read, the new text of each cited line that it
  reworded, the replay, and then the sync.
- When the change has a bug, the updated model stays with that change, and nobody syncs. Say so under Status there, with
  the rule that breaks. Leave the expected results of this record as they are.
- `drift.sh` names only the first cited line that is missing in a stretch. After you replace it, run the script again.
- When the change fixes a finding, move its rule into `PublishProtocol.cfg`, make the fixed behavior the only one in the model,
  turn its test around, and take it off the list above.

## Known weaknesses

Findings 1 to 6, until they are fixed. Findings 4 and 5 are a choice of the design: comments in the code call the guard "slab-granular"
and say that healing closes the rest. Healing runs before the late write, so it does not.

## Not covered

- More than three runs, more than two troubles in one history, more than two commits, more than one caller edge.
- Symbol tables of the registry (`pushRegistry`). They are written per file with their receipt, after a fence check.
- Pushes without a registry (`pushGraphToSpanner` alone, `pushGraphToSpannerAuto`): they have no claim at all.
- `drop-repo` during a run, stored source bodies, the local list of files whose edges changed (`push_dirty_files`).
- That a run which keeps going does end. No rule here is about "eventually".
- Assumed of YugabyteDB: serializable transactions are atomic and in one order; a batch that lost its connection is
  committed whole or not at all, and before its retry touches the same rows.
- Heartbeats are not steps of the model: a job that went stale stays open to a takeover, which allows more than the code
  does. A run that notices its own silence stops itself, which the model counts as an `Error` that may or may not come.

No tool checked the claim that more files or runs add nothing new. The reason to expect it: files are independent except
for edges between two files, which `a` and `b` show, and each finding needs at most three runs.
