----------------------- MODULE PublishProtocolTrace -----------------------
(* Checks a log of real runs, written by replay.test.ts, against the model. *)
EXTENDS PublishProtocol, Sequences, TraceLog
VARIABLE traceAt

Do(e, w) ==
  \/ e.action = "Begin" /\ Begin(w, e.commit, [version |-> e.version, ci |-> e.ci])
  \/ e.action = "Inventory" /\ Inventory(w)
  \/ e.action = "Pull" /\ Pull(w)
  \/ e.action = "ReadHead" /\ \/ ReadHead(w, e.commit, [version |-> e.version, ci |-> e.ci])
                              \/ ReadHeadAgain(w)
  \/ e.action = "IndexAll" /\ IndexAll(w)
  \/ e.action = "Claim" /\ Claim(w)
  \/ e.action = "ClaimRefused" /\ ClaimRefused(w)
  \/ e.action = "TakeFence" /\ TakeFence(w)
  \/ e.action = "ReadFence" /\ ReadFence(w)
  \/ e.action = "FastForward" /\ FastForward(w)
  \/ e.action = "Refence" /\ Refence(w)
  \/ e.action = "Diff" /\ Diff(w)
  \/ e.action = "Plan" /\ Plan(w)
  \/ e.action = "ToPushGraph" /\ ToPushGraph(w)
  \/ e.action = "DeleteRead" /\ DeleteRead(w)
  \/ e.action = "DeleteIncoming" /\ DeleteIncoming(w)
  \/ e.action = "DeleteNodes" /\ DeleteNodes(w, e.file)
  \/ e.action = "DeleteReceipt" /\ DeleteReceipt(w, e.file)
  \/ e.action = "UploadNodes" /\ cur[w] = e.file /\ UploadNodes(w)
  \/ e.action = "UploadEdges" /\ cur[w] = e.file /\ UploadEdges(w)
  \/ e.action = "UploadReceipt" /\ cur[w] = e.file /\ UploadReceipt(w)
  \/ e.action = "Restore" /\ Restore(w)
  \/ e.action = "Stamp" /\ Stamp(w)
  \/ e.action = "ToPushRegistry" /\ ToPushRegistry(w)
  \/ e.action = "Commit" /\ Commit(w)
  \/ e.action = "CommitRefused" /\ CommitRefused(w)
  \/ e.action = "Error" /\ Error(w)
  \/ e.action = "Stopped" /\ Stopped(w)
  \/ e.action = "Crash" /\ Crash(w)
  \/ e.action = "Expire" /\ Expire(w)
  (* The code has one fence check at each of these places. *)
  \/ e.action = "Guard" /\ \/ \E x \in Files : Guard(w, x)
                           \/ HealGuard(w)
                           \/ /\ \/ At(w, "restore") /\ mode[w] = "heal"
                                 \/ At(w, "commit")     \* before a registry request
                              /\ FenceOK(w) /\ UNCHANGED vars

(* What the test read from the database after the step. The first of two steps
   that one request of the code makes has no reading of its own. *)
Seen(e) ==
  e.read => /\ nodes' = e.nodes /\ receipt' = e.receipt /\ writer' = e.writer /\ stamp' = e.stamp
            /\ (edges' = Calls) = e.edge /\ fence' = e.fence
            /\ head' = e.head /\ writerEpoch' = e.writerEpoch
            /\ (active' = None) = e.free
            /\ job'[e.run] = e.job

(* The code sends no request where it has nothing to write. *)
Silent(w) ==
  /\ \/ DeleteIncoming(w)
     \/ \E x \in Files : DeleteNodes(w, x)
     \/ UploadNodes(w)
     \/ UploadEdges(w)
     \/ Restore(w)
     \/ DeleteRead(w) /\ doomed'[w] = {}
  /\ UNCHANGED graph

TraceInit == Init /\ c = TraceLog[1].shape /\ traceAt = 0
Step(e) == Do(e, e.run) /\ Seen(e)
TraceNext ==
  /\ traceAt < Len(TraceLog)
  /\ \/ Step(TraceLog[traceAt + 1]) /\ traceAt' = traceAt + 1
     \/ Silent(TraceLog[traceAt + 1].run) /\ UNCHANGED traceAt
TraceUnfinished == traceAt < Len(TraceLog)
=============================================================================
