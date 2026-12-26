-------------------------- MODULE PublishProtocol --------------------------
(* How several `spannercg index` / `sync` runs publish one repo to a shared  *)
(* YugabyteDB: pushToSpanner in src/index.ts, JobLedger in                   *)
(* src/registry/job-ledger.ts, pushGraphToSpanner in src/db/spanner-push.ts, *)
(* deleteFiles and storeFileBundles in src/db/spanner-store.ts,              *)
(* hydrateScratchFromRemote in src/db/spanner-hydrate.ts.                    *)
(* VERIFY.md, next to this file, maps each action to the code.               *)
EXTENDS Integers, FiniteSets, TLC

CONSTANTS
  Runs,         \* one run of the CLI each
  MaxCrashes,   \* processes that die (kill, power loss), any step
  MaxErrors,    \* runs that stop on an error and record FAILED, any step
  MaxTrouble,   \* all three together
  MaxFreezes,   \* live processes that go silent past the TTL (sleep, SIGSTOP)
  Kinds,        \* what a run can be: [version, ci], ci is `sync --no-local-state`
  StaleFence,   \* fence left in the graph database by a purged registry, or 0
  Faults        \* {} is the code as it is

(* Two commits. `a` is edited, `b` is the same and calls `a`, and `c` is     *)
(* either removed or added by the second one.                                *)
Files == {"a", "b", "c"}
Commits == {1, 2}
Calls == {<<"b", "a">>}      \* cross-file edges: <<owner, target>>
Partial == 8                 \* some rows of a file, the rest is missing
Mixed == 9                   \* rows of two versions of one file at once
Kept == [removed |-> 1, added |-> 2]   \* the commit that has `c`

VARIABLES
  c,                                   \* "removed" or "added", never changes
  head, writerEpoch, active,           \* the repos row
  job, epoch, stale, plan,             \* index_jobs, job_planned_files
  fence, nodes, receipt, edges, stamp, \* the graph database
  writer,                              \* Symbolspan version in each receipt
  pc, want, seenHead, mode, changed, heal, doomed, todo, cur, snap, target, \* memory of a run
  version, ci,                         \* of a run, set when it starts
  whole, held, knows,                  \* local graph: files with all rows, files with some, edges
  hydratedAt,                          \* restingEpoch when a CI sync began, 0 for null
  crashes, errors, freezes

registry == <<head, writerEpoch, active, job, epoch, stale, plan>>
graph    == <<fence, nodes, receipt, writer, edges, stamp>>
scratch  == <<version, ci, whole, held, knows, hydratedAt>>
memory   == <<want, seenHead, mode, changed, heal, doomed, todo, cur, snap, target>>
budget   == <<c, crashes, errors, freezes>>
vars     == <<registry, graph, pc, memory, scratch, budget>>

VerAt(x, v) == CASE x = "a" -> v
                 [] x = "b" -> 1
                 [] x = "c" -> IF v = Kept[c] THEN 1 ELSE 0

Terminal == {"DONE", "FAILED", "ABANDONED"}
None == "none"
(* The epoch of the run that published commit 1. A purged registry forgot it. *)
Past == IF StaleFence = 0 THEN 1 ELSE 0

Init ==
  /\ c \in {"removed", "added"}
  /\ head = 1 /\ writerEpoch = Past /\ active = None
  /\ job = [w \in Runs |-> None] /\ epoch = [w \in Runs |-> 0]
  /\ stale = [w \in Runs |-> FALSE] /\ plan = [w \in Runs |-> {}]
  /\ fence = IF StaleFence = 0 THEN Past ELSE StaleFence
  /\ nodes = [x \in Files |-> VerAt(x, 1)]
  /\ receipt = [x \in Files |-> VerAt(x, 1)]
  /\ writer = [x \in Files |-> IF VerAt(x, 1) = 0 THEN 0 ELSE 1]
  /\ edges = Calls /\ stamp = 1
  /\ version = [w \in Runs |-> 0] /\ ci = [w \in Runs |-> FALSE]
  /\ whole = [w \in Runs |-> {}] /\ held = [w \in Runs |-> {}]
  /\ knows = [w \in Runs |-> {}] /\ hydratedAt = [w \in Runs |-> 0]
  /\ pc = [w \in Runs |-> "idle"]
  /\ want = [w \in Runs |-> 0] /\ seenHead = [w \in Runs |-> 0]
  /\ mode = [w \in Runs |-> "push"]
  /\ changed = [w \in Runs |-> {}] /\ heal = [w \in Runs |-> {}]
  /\ doomed = [w \in Runs |-> {}]
  /\ todo = [w \in Runs |-> {}] /\ cur = [w \in Runs |-> None]
  /\ snap = [w \in Runs |-> [x \in Files |-> 0]]
  /\ target = [w \in Runs |-> 0]
  /\ crashes = 0 /\ errors = 0 /\ freezes = 0

Goto(w, l) == pc' = [pc EXCEPT ![w] = l]
At(w, l) == pc[w] = l
(* The predicate inside every ledger transaction (JobLedger.predicated). *)
Holds(w) == \/ "noPredicate" \in Faults /\ job[w] # None
            \/ epoch[w] = writerEpoch /\ job[w] \notin Terminal
(* SpannerStore.fenceWrites: each write to the graph checks the fence in its own transaction. *)
MayWrite(w) == fence = epoch[w] \/ "unfencedWrites" \in Faults

---------------------------------------------------------------------------
(* Claiming *)

(* A local graph of the whole checkout, from `index` or a clone with .spannercg/. *)
Full(w) == whole' = [whole EXCEPT ![w] = Files] /\ knows' = [knows EXCEPT ![w] = Calls]

(* getRepoHeadSha + `git merge-base --is-ancestor`, before the claim. *)
ReadHead(w, v, k) ==
  /\ At(w, "idle") /\ ~k.ci /\ v >= head
  /\ want' = [want EXCEPT ![w] = v] /\ seenHead' = [seenHead EXCEPT ![w] = head]
  /\ version' = [version EXCEPT ![w] = k.version] /\ Full(w)
  /\ Goto(w, "claim")
  /\ UNCHANGED <<registry, graph, mode, changed, heal, doomed, todo, cur, snap, target, ci, held, hydratedAt, budget>>

(* The same for a run that has its local graph already. *)
ReadHeadAgain(w) ==
  /\ At(w, "readHead")
  /\ IF want[w] >= head
     THEN seenHead' = [seenHead EXCEPT ![w] = head] /\ Goto(w, "claim")
     ELSE UNCHANGED seenHead /\ Goto(w, "end")
  /\ UNCHANGED <<registry, graph, want, mode, changed, heal, doomed, todo, cur, snap, target, scratch, budget>>


Fresh(j) == job[j] \notin Terminal /\ ~stale[j]
Free == IF active = None THEN TRUE ELSE job[active] \in Terminal
LastDone == LET d == {epoch[j] : j \in {k \in Runs : job[k] = "DONE"}}
            IN IF d = {} THEN Past ELSE CHOOSE m \in d : \A n \in d : n <= m
Unfinished == {j \in Runs : job[j] # None /\ epoch[j] > LastDone}

(* `sync --no-local-state` in src/bin/codegraph.ts, a new checkout each time. *)
(* It first asks JobLedger.restingEpoch. When the newest run did not end as   *)
(* DONE, it indexes the whole checkout.                                       *)
Resting == IF LastDone = writerEpoch THEN writerEpoch ELSE 0
Begin(w, v, k) ==
  /\ At(w, "idle") /\ k.ci
  /\ want' = [want EXCEPT ![w] = v] /\ version' = [version EXCEPT ![w] = k.version]
  /\ hydratedAt' = [hydratedAt EXCEPT ![w] = Resting]
  /\ IF Resting = 0 /\ "graphMayMove" \notin Faults
     THEN Full(w) /\ Goto(w, "readHead") /\ UNCHANGED ci
     ELSE ci' = [ci EXCEPT ![w] = TRUE] /\ Goto(w, "inventory") /\ UNCHANGED <<whole, knows>>
  /\ UNCHANGED <<registry, graph, seenHead, mode, changed, heal, doomed, todo, cur, snap, target, held, budget>>

(* hydrateScratchFromRemote, first read: the receipts of all files. The sync  *)
(* extracts new files and those whose receipt has other content or another    *)
(* version, so it holds them whole.                                           *)
Inventory(w) ==
  /\ At(w, "inventory")
  /\ whole' = [whole EXCEPT ![w] = {x \in Files : VerAt(x, want[w]) # 0 /\
       (receipt[x] # VerAt(x, want[w]) \/ (writer[x] # version[w] /\ "partialUpgrade" \notin Faults))}]
  /\ changed' = [changed EXCEPT ![w] =
       {x \in Files : receipt[x] # 0 /\ (VerAt(x, want[w]) = 0 \/ x \in whole'[w])}]
  /\ Goto(w, "pull")
  /\ UNCHANGED <<registry, graph, want, seenHead, mode, heal, doomed, todo, cur, snap, target, version, ci, held, knows, hydratedAt, budget>>

(* Its other reads: the edges into files that changed, with the rows at their *)
(* other end, and the targets of files that are extracted again. Then `sync`  *)
(* works on the scratch alone.                                                *)
Pull(w) ==
  /\ At(w, "pull")
  /\ LET old == changed[w]
         into == {e \in edges : e[2] \in old /\ e[1] \notin old \cup whole[w]}
         found == {e \in Calls : e[1] \in whole[w] /\ (e[2] \in whole[w] \/ nodes[e[2]] # 0)}
     IN /\ knows' = [knows EXCEPT ![w] = into \cup found]
        /\ held' = [held EXCEPT ![w] =
             ({e[1] : e \in into} \cup {e[2] : e \in found}) \ whole[w]]
  /\ changed' = [changed EXCEPT ![w] = {}]
  /\ Goto(w, "readHead")
  /\ UNCHANGED <<registry, graph, want, seenHead, mode, heal, doomed, todo, cur, snap, target, version, ci, whole, hydratedAt, budget>>

HeadMoved(w) == "staleHeadCheck" \notin Faults /\ head # seenHead[w]

(* The rows that a CI sync pulled are still what the graph holds. *)
Moved(w) == ci[w] /\ hydratedAt[w] # writerEpoch /\ "graphMayMove" \notin Faults
MayClaim(w) == /\ At(w, "claim") /\ ~HeadMoved(w)
               /\ IF Free THEN TRUE ELSE stale[active] \/ "noExclusion" \in Faults

(* JobLedger.claim, one transaction. *)
Claim(w) ==
  /\ MayClaim(w) /\ ~Moved(w)
  /\ writerEpoch' = IF "sameEpoch" \in Faults /\ writerEpoch > 0 THEN writerEpoch ELSE writerEpoch + 1
  /\ epoch' = [epoch EXCEPT ![w] = writerEpoch']
  /\ active' = w
  /\ job' = [j \in Runs |-> IF j = w THEN "PENDING"
                            ELSE IF j = active /\ ~Free THEN "ABANDONED" ELSE job[j]]
  /\ heal' = [heal EXCEPT ![w] =
       IF "noHeal" \in Faults THEN {}
       ELSE IF "healActiveOnly" \in Faults THEN (IF Free THEN {} ELSE plan[active])
       ELSE UNION {plan[j] : j \in Unfinished}]
  /\ Goto(w, "fence")
  /\ UNCHANGED <<head, stale, plan, graph, want, seenHead, mode, changed, doomed, todo, cur, snap, target, scratch, budget>>

(* The claim is refused as `graph-moved`: the run indexes the whole checkout. *)
IndexAll(w) ==
  /\ MayClaim(w) /\ Moved(w)
  /\ ci' = [ci EXCEPT ![w] = FALSE] /\ Full(w) /\ held' = [held EXCEPT ![w] = {}]
  /\ Goto(w, "readHead")
  /\ UNCHANGED <<registry, graph, memory, version, hydratedAt, budget>>

ClaimRefused(w) ==
  /\ At(w, "claim")
  /\ IF HeadMoved(w) THEN TRUE
     ELSE IF Free THEN FALSE ELSE Fresh(active) /\ "noExclusion" \notin Faults
  /\ Goto(w, "end")
  /\ UNCHANGED <<registry, graph, memory, scratch, budget>>

(* casMetadata on the fence key, one transaction in the graph database. *)
TakeFence(w) ==
  /\ At(w, "fence")
  /\ IF fence < epoch[w]
     THEN fence' = epoch[w] /\ Goto(w, "diff")
     ELSE Goto(w, "readFence") /\ UNCHANGED fence
  /\ UNCHANGED <<registry, nodes, receipt, writer, edges, stamp, memory, scratch, budget>>

ReadFence(w) ==
  /\ At(w, "readFence")
  /\ target' = [target EXCEPT ![w] = fence + 1] /\ Goto(w, "forward")
  /\ UNCHANGED <<registry, graph, want, seenHead, mode, changed, heal, doomed, todo, cur, snap, scratch, budget>>

(* JobLedger.fastForwardEpoch, then the second casMetadata. *)
FastForward(w) ==
  /\ At(w, "forward") /\ Holds(w)
  /\ epoch' = [epoch EXCEPT ![w] = target[w]] /\ writerEpoch' = target[w]
  /\ Goto(w, "refence")
  /\ UNCHANGED <<head, active, job, stale, plan, graph, memory, scratch, budget>>
Refence(w) ==
  /\ At(w, "refence") /\ fence < epoch[w]
  /\ fence' = epoch[w] /\ Goto(w, "diff")
  /\ UNCHANGED <<registry, nodes, receipt, writer, edges, stamp, memory, scratch, budget>>

---------------------------------------------------------------------------
(* Planning *)

Gone(w) == {x \in Files : VerAt(x, want[w]) = 0}

(* computePushDiff: one read of the remote receipts. *)
Diff(w) ==
  /\ At(w, "diff")
  /\ changed' = [changed EXCEPT ![w] = {x \in Files :
       receipt[x] # VerAt(x, want[w]) \/ (receipt[x] # 0 /\ writer[x] # version[w])}]
  /\ doomed' = [doomed EXCEPT ![w] = {x \in changed'[w] : receipt[x] # 0}]
  /\ Goto(w, "plan")
  /\ UNCHANGED <<registry, graph, want, seenHead, mode, heal, todo, cur, snap, target, scratch, budget>>

(* persistPlannedFiles: changed and removed files. An empty plan sends no    *)
(* transaction, so nothing checks the claim then.                            *)
Planned(w) == IF "healActiveOnly" \in Faults THEN changed[w] \ Gone(w) ELSE changed[w]
Plan(w) ==
  /\ At(w, "plan") /\ (Holds(w) \/ Planned(w) = {})
  /\ plan' = [plan EXCEPT ![w] = Planned(w)]
  /\ Goto(w, "toGraph")
  /\ UNCHANGED <<head, writerEpoch, active, job, epoch, stale, graph, memory, scratch, budget>>

ToPushGraph(w) ==
  /\ At(w, "toGraph") /\ Holds(w) /\ job[w] = "PENDING"
  /\ job' = [job EXCEPT ![w] = "PUSH_GRAPH"]
  /\ Goto(w, IF changed[w] = {} THEN "stamp" ELSE "delRead")
  /\ UNCHANGED <<head, writerEpoch, active, epoch, stale, plan, graph, memory, scratch, budget>>

---------------------------------------------------------------------------
(* deleteFiles. No Guard before it on the push path: only MayWrite. *)

(* healPaths in pushToSpanner, also the files that this run does not have. *)
HealSet(w) == IF "healActiveOnly" \in Faults THEN heal[w] \ Gone(w) ELSE heal[w]
Batch(w) == IF mode[w] = "push" THEN changed[w] ELSE HealSet(w)
Upload(w) == Batch(w) \ Gone(w)

(* The ids to delete. Before that, filterPathsWithRemoteNodes looks for new   *)
(* files with rows but no receipt; a new file without rows is not deleted.    *)
DeleteRead(w) ==
  /\ At(w, "delRead")
  /\ snap' = [snap EXCEPT ![w] = nodes]
  /\ doomed' = [doomed EXCEPT ![w] =
       IF mode[w] = "push" THEN @ \cup {x \in changed[w] : nodes[x] # 0} ELSE @]
  /\ todo' = [todo EXCEPT ![w] = IF doomed'[w] = {} THEN Upload(w) ELSE doomed'[w]]
  /\ Goto(w, IF doomed'[w] = {} THEN "slab" ELSE "delEdges")
  /\ UNCHANGED <<registry, graph, want, seenHead, mode, changed, heal, cur, target, scratch, budget>>

DeleteIncoming(w) ==      \* edges from files outside the batch
  /\ At(w, "delEdges") /\ MayWrite(w)
  /\ edges' = {e \in edges : e[2] \notin doomed[w] \/ e[1] \in doomed[w]}
  /\ Goto(w, "delNodes")
  /\ UNCHANGED <<registry, fence, nodes, receipt, writer, stamp, memory, scratch, budget>>

DeleteNodes(w, x) ==      \* a file's own edges go with its nodes (ON DELETE CASCADE)
  /\ At(w, "delNodes") /\ x \in todo[w] /\ MayWrite(w)
  /\ nodes' = [nodes EXCEPT ![x] = IF snap[w][x] = 0 THEN nodes[x]
                                   ELSE IF nodes[x] \in {0, snap[w][x]} THEN 0 ELSE Mixed]
  /\ edges' = IF nodes'[x] = nodes[x] THEN edges ELSE {e \in edges : e[1] # x}
  /\ todo' = [todo EXCEPT ![w] = IF todo[w] = {x} THEN doomed[w] ELSE @ \ {x}]
  /\ Goto(w, IF todo[w] = {x} THEN "delReceipts" ELSE "delNodes")
  /\ UNCHANGED <<registry, fence, receipt, writer, stamp, want, seenHead, mode, changed, heal, doomed, cur, snap, target, scratch, budget>>

DeleteReceipt(w, x) ==
  /\ At(w, "delReceipts") /\ x \in todo[w] /\ MayWrite(w)
  /\ receipt' = [receipt EXCEPT ![x] = 0] /\ writer' = [writer EXCEPT ![x] = 0]
  /\ todo' = [todo EXCEPT ![w] = IF todo[w] = {x} THEN Upload(w) ELSE @ \ {x}]
  /\ Goto(w, IF todo[w] # {x} THEN "delReceipts"
             ELSE IF Upload(w) = {} THEN "restore" ELSE "slab")
  /\ UNCHANGED <<registry, fence, nodes, edges, stamp, want, seenHead, mode, changed, heal, doomed, cur, snap, target, scratch, budget>>

---------------------------------------------------------------------------
(* pushFileSlabs, one file to a slab: guard, then the stages of storeFileBundles *)

FenceOK(w) == fence = epoch[w]

Guard(w, x) ==
  /\ At(w, "slab") /\ x \in todo[w] /\ FenceOK(w)
  /\ cur' = [cur EXCEPT ![w] = x]
  /\ Goto(w, "upNodes")
  /\ UNCHANGED <<registry, graph, want, seenHead, mode, changed, heal, doomed, todo, snap, target, scratch, budget>>

UploadNodes(w) ==
  /\ At(w, "upNodes") /\ MayWrite(w)
  /\ LET x == cur[w] v == VerAt(cur[w], want[w]) IN
     nodes' = [nodes EXCEPT ![x] =
       IF x \in whole[w] THEN IF nodes[x] \in {0, v} THEN v ELSE Mixed
       ELSE IF x \notin held[w] \/ nodes[x] = v THEN nodes[x]
       ELSE IF nodes[x] \in {0, Partial} THEN Partial ELSE Mixed]
  /\ Goto(w, "upEdges")
  /\ UNCHANGED <<registry, fence, receipt, writer, edges, stamp, memory, scratch, budget>>

NextSlab(w) ==
  /\ todo' = [todo EXCEPT ![w] = @ \ {cur[w]}]
  /\ Goto(w, IF todo[w] = {cur[w]} THEN "restore" ELSE "slab")

Owned(w) == {e \in knows[w] : e[1] = cur[w]}
NoParent(w) == nodes[cur[w]] = 0 /\ (cur[w] \in whole[w] \/ Owned(w) # {})
UploadEdges(w) ==         \* fails on the foreign key when the nodes are gone
  /\ At(w, "upEdges") /\ MayWrite(w) /\ ~NoParent(w)
  /\ edges' = edges \cup Owned(w)
  /\ Goto(w, "upReceipt")
  /\ UNCHANGED <<registry, fence, nodes, receipt, writer, stamp, memory, scratch, budget>>

UploadReceipt(w) ==
  /\ At(w, "upReceipt") /\ MayWrite(w)
  /\ receipt' = [receipt EXCEPT ![cur[w]] = VerAt(cur[w], want[w])]
  /\ writer' = [writer EXCEPT ![cur[w]] = version[w]]
  /\ NextSlab(w)
  /\ UNCHANGED <<registry, fence, nodes, edges, stamp, want, seenHead, mode, changed, heal, doomed, cur, snap, target, scratch, budget>>

---------------------------------------------------------------------------
(* After the slabs *)

(* restoreIncomingEdges: callers outside the batch. Guarded only while healing. *)
Restored(w) == {e \in knows[w] : e[2] \in Upload(w) \cap (whole[w] \cup held[w]) /\ e[1] \notin Batch(w)
                              /\ VerAt(e[1], want[w]) # 0}
Restore(w) ==
  /\ At(w, "restore") /\ MayWrite(w)
  /\ mode[w] = "heal" => FenceOK(w)
  /\ \A e \in Restored(w) : nodes[e[1]] # 0
  /\ edges' = IF "noRestore" \in Faults THEN edges ELSE edges \cup Restored(w)
  /\ Goto(w, IF mode[w] = "push" THEN "stamp" ELSE "toRegistry")
  /\ UNCHANGED <<registry, fence, nodes, receipt, writer, stamp, memory, scratch, budget>>

(* stampMetadata: no Guard, only MayWrite. *)
Stamp(w) ==
  /\ At(w, "stamp") /\ MayWrite(w)
  /\ stamp' = want[w]
  /\ Goto(w, IF HealSet(w) = {} THEN "toRegistry" ELSE "healGuard")
  /\ UNCHANGED <<registry, fence, nodes, receipt, writer, edges, memory, scratch, budget>>

HealGuard(w) ==           \* pushToSpanner, "Takeover healing"
  /\ At(w, "healGuard") /\ FenceOK(w)
  /\ mode' = [mode EXCEPT ![w] = "heal"]
  /\ doomed' = [doomed EXCEPT ![w] = HealSet(w)]
  /\ Goto(w, "delRead")
  /\ UNCHANGED <<registry, graph, want, seenHead, changed, heal, todo, cur, snap, target, scratch, budget>>

ToPushRegistry(w) ==
  /\ At(w, "toRegistry") /\ Holds(w) /\ job[w] = "PUSH_GRAPH"
  /\ job' = [job EXCEPT ![w] = "PUSH_REGISTRY"]
  /\ Goto(w, "commit")
  /\ UNCHANGED <<head, writerEpoch, active, epoch, stale, plan, graph, memory, scratch, budget>>

(* commitPoint, one transaction. *)
Commit(w) ==
  /\ At(w, "commit") /\ Holds(w)
  /\ job' = [job EXCEPT ![w] = "DONE"] /\ head' = want[w] /\ active' = None
  /\ Goto(w, "end")
  /\ UNCHANGED <<writerEpoch, epoch, stale, plan, graph, memory, scratch, budget>>
CommitRefused(w) ==
  /\ At(w, "commit") /\ ~Holds(w)
  /\ Goto(w, "end")
  /\ UNCHANGED <<registry, graph, memory, scratch, budget>>

---------------------------------------------------------------------------
(* What goes wrong *)

Trouble == crashes + errors + freezes
Working(w) == pc[w] \notin {"idle", "inventory", "pull", "readHead", "claim", "end", "dead"}

(* JobLedger.fail: a transaction like the others, so it does nothing after a takeover. *)
RecordFailure(w) ==
  /\ IF Holds(w)
     THEN job' = [job EXCEPT ![w] = "FAILED"] /\ active' = None
     ELSE UNCHANGED <<job, active>>
  /\ Goto(w, "end")
  /\ UNCHANGED <<head, writerEpoch, epoch, stale, plan, graph, memory, scratch>>

(* A lost connection, a full disk, a self-fence of HeartbeatRunner.assertLive. *)
Error(w) ==
  /\ Working(w) /\ errors < MaxErrors /\ Trouble < MaxTrouble /\ errors' = errors + 1
  /\ RecordFailure(w) /\ UNCHANGED <<c, crashes, freezes>>

(* The code's own refusals: a predicate, a guard or the foreign key says no. *)
Stopped(w) ==
  /\ \/ pc[w] \in {"forward", "toGraph", "toRegistry"} /\ ~Holds(w)
     \/ At(w, "plan") /\ ~Holds(w) /\ Planned(w) # {}
     \/ At(w, "refence") /\ fence >= epoch[w]
     \/ pc[w] \in {"slab", "healGuard"} /\ ~FenceOK(w)
     \/ At(w, "restore") /\ mode[w] = "heal" /\ ~FenceOK(w)
     \/ At(w, "restore") /\ \E e \in Restored(w) : nodes[e[1]] = 0
     \/ At(w, "upEdges") /\ NoParent(w)
     \/ /\ pc[w] \in {"delEdges", "delNodes", "delReceipts", "upNodes", "upEdges",
                      "upReceipt", "restore", "stamp"}
        /\ ~MayWrite(w)
  /\ RecordFailure(w) /\ UNCHANGED budget

Crash(w) ==
  /\ Working(w) /\ crashes < MaxCrashes /\ Trouble < MaxTrouble /\ crashes' = crashes + 1
  /\ Goto(w, "dead")
  /\ UNCHANGED <<registry, graph, memory, scratch, c, errors, freezes>>

(* heartbeat_at is older than the TTL. *)
Expire(w) ==
  /\ job[w] \notin Terminal \cup {None} /\ ~stale[w]
  /\ \/ At(w, "dead") /\ UNCHANGED freezes
     \/ ~At(w, "dead") /\ freezes < MaxFreezes /\ Trouble < MaxTrouble /\ freezes' = freezes + 1
  /\ stale' = [stale EXCEPT ![w] = TRUE]
  /\ UNCHANGED <<head, writerEpoch, active, job, epoch, plan, graph, pc, memory, scratch, c, crashes, errors>>

AllEnded == /\ \A w \in Runs : pc[w] \in {"end", "dead"}
            /\ UNCHANGED vars

Next ==
  \/ \E w \in Runs, v \in Commits, k \in Kinds : ReadHead(w, v, k)
  \/ \E w \in Runs, v \in Commits, k \in Kinds : Begin(w, v, k)
  \/ \E w \in Runs : Inventory(w)
  \/ \E w \in Runs : Pull(w)
  \/ \E w \in Runs : ReadHeadAgain(w)
  \/ \E w \in Runs : IndexAll(w)
  \/ \E w \in Runs : Claim(w)
  \/ \E w \in Runs : ClaimRefused(w)
  \/ \E w \in Runs : TakeFence(w)
  \/ \E w \in Runs : ReadFence(w)
  \/ \E w \in Runs : FastForward(w)
  \/ \E w \in Runs : Refence(w)
  \/ \E w \in Runs : Diff(w)
  \/ \E w \in Runs : Plan(w)
  \/ \E w \in Runs : ToPushGraph(w)
  \/ \E w \in Runs : DeleteRead(w)
  \/ \E w \in Runs : DeleteIncoming(w)
  \/ \E w \in Runs, x \in Files : DeleteNodes(w, x)
  \/ \E w \in Runs, x \in Files : DeleteReceipt(w, x)
  \/ \E w \in Runs, x \in Files : Guard(w, x)
  \/ \E w \in Runs : UploadNodes(w)
  \/ \E w \in Runs : UploadEdges(w)
  \/ \E w \in Runs : UploadReceipt(w)
  \/ \E w \in Runs : Restore(w)
  \/ \E w \in Runs : Stamp(w)
  \/ \E w \in Runs : HealGuard(w)
  \/ \E w \in Runs : ToPushRegistry(w)
  \/ \E w \in Runs : Commit(w)
  \/ \E w \in Runs : CommitRefused(w)
  \/ \E w \in Runs : Error(w)
  \/ \E w \in Runs : Stopped(w)
  \/ \E w \in Runs : Crash(w)
  \/ \E w \in Runs : Expire(w)
  \/ AllEnded

---------------------------------------------------------------------------
(* The rules. VERIFY.md says each in one sentence. *)

OneWriter ==
  Cardinality({w \in Runs : job[w] \notin Terminal \cup {None}}) <= 1

OnlyStaleIsTakenOver ==
  \A w \in Runs : job[w] = "ABANDONED" => stale[w]

OneFenceHolder ==
  \A w, u \in Runs : w # u /\ job[w] # None /\ job[u] # None => epoch[w] # epoch[u]

GraphIs(v) ==
  /\ \A x \in Files : nodes[x] = VerAt(x, v) /\ receipt[x] = VerAt(x, v)
  /\ edges = {e \in Calls : VerAt(e[1], v) # 0 /\ VerAt(e[2], v) # 0}

(* The newest claim ended as DONE, and nobody has claimed since. *)
Published == \E w \in Runs : job[w] = "DONE" /\ epoch[w] = writerEpoch
PublishedIsComplete == Published => GraphIs(head)
(* Every file was written by the version of the newest run. *)
OneVersion == \A w \in Runs : job[w] = "DONE" /\ epoch[w] = writerEpoch =>
                \A x \in Files : writer[x] \in {0, version[w]}
StampIsHead == Published => stamp = head

(* The next step of w would commit, so this says: no commit moves head back. *)
HeadNeverMovesBack == \A w \in Runs : At(w, "commit") /\ Holds(w) => want[w] >= head


(* For the config files. *)
OneKind == {[version |-> 1, ci |-> FALSE]}
AnyKind == [version : {1, 2}, ci : BOOLEAN]
Alike == Permutations(Runs)

(* Two states are the same when they differ only in memory that nobody reads *)
(* any more: of a run that is over, or of a step that is behind it.          *)
Needed(w) ==
  IF pc[w] \in {"idle", "end", "dead"} THEN <<job[w] = "DONE" /\ version[w] = 1>>
  ELSE <<want[w], version[w], whole[w], held[w], knows[w], mode[w], heal[w],
         IF pc[w] \in {"inventory", "pull", "readHead", "claim"} THEN <<ci[w], hydratedAt[w], seenHead[w]>>
         ELSE IF pc[w] = "forward" THEN <<target[w]>>
         ELSE IF pc[w] = "delNodes" THEN <<snap[w]>> ELSE <<>>,
         changed[w], doomed[w], todo[w], cur[w]>>
View == <<registry, graph, pc, budget, [w \in Runs |-> Needed(w)]>>
=============================================================================
