# How the YugabyteDB backend is tested

This page is for contributors, and for anyone deciding whether to rely on the backend. It lists what is tested and how, the results so far, and what nobody has tested yet. To set the backend up, see [Use YugabyteDB instead of Spanner](../README.md#use-yugabytedb-instead-of-spanner).

All results are from December 2026, on YugabyteDB 2025.2.9.1. The 3-node clusters ran in Docker on one machine with 4 CPU cores and 16 GB of memory, which also ran the clients. Read the timings as an upper bound for that small setup, not as what a real cluster does.

## What runs on every change

[`yugabyte.yml`](../.github/workflows/yugabyte.yml) runs these on 1 node and again on 3 nodes, and fails if any suite is skipped:

| Suite | What it checks |
|---|---|
| `__tests__/*-omni.test.ts` | Upstream's Spanner integration suites, run unchanged against YugabyteDB: publishing, crash recovery, concurrent writers, cross-repo questions, `drop-repo`. |
| `yugabyte/driver.test.ts` | The driver: transactions, conflicts, bad rows in a batch, lost connections, a full node, and graph and search queries compared with a plain walk of the same data. |
| `yugabyte/journey.test.ts` | The real CLI: setup, index, status, explore, sync, an outage and recovery, drop, re-index. |
| `yugabyte/many-repos.test.ts` | 45 repos on one cluster, more than one node can serve if `status` reads them all at once. |
| `yugabyte/failover.test.ts` | Kills one of 3 nodes under load (3-node run only). Nothing may be lost or applied twice. |

The query translation, endpoint parsing and error messages are unit tests in `__tests__/yugabyte-dialect.test.ts`, part of `npm test`.

## Results from larger manual tests

### Many repos

Being measured.

### Losing a node

On 3 nodes with 3 copies of the data, with reads, transactions and uploads running:

| Node 3 is | Result |
|---|---|
| Killed, or cut off from the network | No writes lost. Work moves to the other nodes. |
| Frozen (accepts connections, never answers) | No writes lost. Work continues after about 25 seconds. |

### Large repos

| Repo | Size | Result |
|---|---|---|
| Django | 3,031 files | First upload in 41 seconds, on 1 node |
| Kubernetes | 2.5 million rows | First upload in 7 minutes, on 3 nodes; contents match the local index |
| Linux kernel | 72,571 files, 2.1M symbols, 6.7M relationships | First upload in 28 minutes, one-file publish in 6 seconds, on 3 nodes; contents match |

### Same answers as a local index

On Express, `explore` gave the same output from YugabyteDB as from a local index, for all 6 questions tried.

## What is not tested

- Nodes on separate machines, or across regions. Every cluster so far ran on one machine.
- More than one YugabyteDB version.
- Managed YugabyteDB (Aeon).
- Many engineers querying at the same time.
- Upstream's long random-failure run (`registry-chaos-omni.test.ts`) on YugabyteDB.
- A real Cloud Spanner instance after the changes made for this backend. Code shared with Spanner is covered by unit tests only.

## Run the tests yourself

You need Docker and Node.js 22.16 or later.

1. Build, and start a cluster of 1 or 3 nodes on ports 5433 to 5435:

   ```bash
   npm ci && npm run build
   scripts/ci/yugabyte-start.sh 2025.2.9.1-b3 3
   export SPANNERCG_YUGABYTE_ENDPOINT=localhost:5433,localhost:5434,localhost:5435
   ```

2. Run the integration suites. They take 5 to 10 minutes, and create and drop only their own `cg-*` databases:

   ```bash
   npx vitest run -c vitest.yugabyte.config.ts
   ```

3. Run the ones that are left out by default:

   ```bash
   # Kill a node under load
   SPANNERCG_YUGABYTE_STOPPABLE_NODE=spannercg-yb3 \
     npx vitest run -c vitest.yugabyte.config.ts __tests__/yugabyte/failover.test.ts

   # More repos
   SPANNERCG_YUGABYTE_MANY_REPOS=300 \
     npx vitest run -c vitest.yugabyte.config.ts __tests__/yugabyte/many-repos.test.ts
   ```

4. Remove the cluster:

   ```bash
   docker rm -fv spannercg-yb1 spannercg-yb2 spannercg-yb3 && docker network rm spannercg-yb
   ```
