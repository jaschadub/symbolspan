---
name: publish-protocol
description: Use when changing how a run publishes to the shared database - pushToSpanner in src/index.ts, JobLedger in src/registry/job-ledger.ts, `sync --no-local-state` in src/bin/codegraph.ts, hydrateScratchFromRemote in src/db/spanner-hydrate.ts, readRestingEpoch in src/db/resting-graph.ts, pushVersion, pushGraphToSpanner, pushFileSlabs, restoreIncomingEdges or stampMetadata in src/db/spanner-push.ts, deleteFiles, storeFileBundles or casMetadata in src/db/spanner-store.ts, or transactions and batch writes in src/db/yugabyte/client.ts. A TLA+ model covers this code.
---

Read verify/publish-protocol/VERIFY.md and follow it.
