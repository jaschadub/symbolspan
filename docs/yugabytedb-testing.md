# How the YugabyteDB and PostgreSQL backends are tested

This page is for contributors, and for anyone deciding whether to rely on one of them. PostgreSQL uses the same driver and queries, and has [its own section](#postgresql); the rest is about YugabyteDB. It lists what is tested and how, the results so far, and what nobody has tested yet. Findings that are not about the database, such as whether Symbolspan saves an agent tokens, are in [Test findings](../benchmarks/README.md). To set the backend up, see the [YugabyteDB quick start](yugabytedb.md#quick-start-with-yugabytedb).

All results are from December 2026, on YugabyteDB 2025.2.9.1. The 3-node clusters ran in Docker on one machine with 4 CPU cores and 16 GB of memory, which also ran the clients. Read the timings as an upper bound for that small setup, not as what a real cluster does.

## What runs on every change

[`yugabyte.yml`](../.github/workflows/yugabyte.yml) runs these on 1 node and again on 3 nodes, and fails if any suite is skipped:

| Suite | What it checks |
|---|---|
| `__tests__/*-omni.test.ts` | Upstream's Spanner integration suites, run unchanged against YugabyteDB: publishing, crash recovery, concurrent writers, cross-repo questions, `drop-repo`. |
| `yugabyte/driver.test.ts` | The driver: transactions, conflicts, bad rows in a batch, lost connections, a full node, and graph and search queries compared with a plain walk of the same data. |
| `yugabyte/journey.test.ts` | The real CLI: setup, index, status, explore, sync, an outage and recovery, drop, re-index. |
| `yugabyte/publish-retry.test.ts` | A publish that fails halfway, then a retry: no calls between files may be lost. |
| `yugabyte/many-repos.test.ts` | 45 repos on one cluster, more than one node can serve if `status` reads them all at once. |
| `yugabyte/failover.test.ts` | Kills one of 3 nodes under load (3-node run only). Nothing may be lost or applied twice. |

The query translation, endpoint parsing and error messages are unit tests in `__tests__/yugabyte-dialect.test.ts`, part of `npm test`.

## Results from larger manual tests

### Many repos

353 real npm and PyPI packages, 1.35 million symbols in total, each in its own database on one 3-node cluster, uploaded four at a time. All 353 loaded with no failed uploads, and `status` read every one back.

| With all 353 loaded | Result |
|---|---|
| `explore` in one repo | About 1 second |
| `repos` | 0.3 seconds |
| `status --repo` | 0.7 seconds |
| `status` over all repos | 33 to 35 seconds, at most 11 connections per node |
| Upload of one more small repo, nothing else running | 9 seconds |
| Dropping a database | About 45 seconds |
| Memory per node | 2.2 to 3.1 GB |
| Disk per node | 14 GB. On the node measured, 7 GB was the write-ahead log and 2.3 GB was data. |

During the load, average upload time grew from about 20 to 47 seconds. The machine was also running builds and other tests then, so that growth is not a clean measurement of the cluster.

The list of the 353 packages was not kept, so this exact run cannot be repeated. `yugabyte/many-repos.test.ts` does a similar run with small generated repos: see [Run the tests yourself](#run-the-tests-yourself).

Two earlier attempts failed at 220 to 230 repos. The causes, and what fixed them:

| Cause | Fix |
|---|---|
| `status` opened every repo at once, 8 connections each. Nodes ran out of connections, most repos showed as empty, and running uploads failed. | It now reads 8 repos at a time with one connection each. A client that finds a node full waits up to 30 seconds and tries other nodes. |
| YugabyteDB's usage report, sent every 15 minutes, keeps a connection open to every database. | Start every node with `--callhome=false`. |
| The master process reached its 512 MB memory limit, so creating a database stalled until it timed out. | Give it more memory: see [sizing](yugabytedb.md#run-yugabytedb-for-your-team). The final run used 1.25 GB for the master and 2.75 GB for the tablet server. |

The run also showed that a `sync` without local state, which is what CI does, saved totals for only the files it had pulled, so `status` could show 0 symbols for a healthy repo. This affected Spanner as well and is fixed.

### Publishing while things fail

[`verify/publish-protocol`](../verify/publish-protocol/VERIFY.md) holds a TLA+ model of publishing with crashes, errors and competing writers, and tests that replay its steps against the real code. It led to six fixes. `yugabyte/publish-retry.test.ts` covers the first four in part. The last two are about a run that goes silent for more than 5 minutes, such as on a laptop that sleeps, while someone else publishes the same repo: when it woke, it could overwrite part of the newer graph, or its commit stamp. Now every write checks, in its own transaction, that no newer run has taken over. `frozen-run-omni.test.ts` freezes the real CLI to test this, and `write-fence-omni.test.ts` takes a repo over in the middle of an upload. The model also covers different versions of Symbolspan on one database and syncs without local state, as in CI. That led to a seventh fix: such a sync lost symbols after a run that had stopped halfway, or when another run published at the same time (`ci-sync-retry-omni.test.ts`). CI checks the model on each pull request, and fails when the code that it describes changed without a recheck. The replay against a database is not part of CI.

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

On the Linux kernel, every new process first downloads all symbols to build its search index, which took 77 seconds and 1.4 GB of memory. With `SYMBOLSPAN_NO_SEARCH_SHIM=1` it searches in the database instead, in 4 seconds, but [questions in plain words](../using-symbolspan.md#ask-in-your-own-words) then find the right file less often.

### Same answers as a local index

On Express, `explore` gave the same output from YugabyteDB as from a local index, for all 6 questions tried.

## PostgreSQL

[`postgres.yml`](../.github/workflows/postgres.yml) runs the suites above, except the one that kills a node, on PostgreSQL 14 and 18. The PostgreSQL 18 server is set up to sort by language rules (ICU), to check that Symbolspan's databases still sort by byte. Two more tests cover what only PostgreSQL does: refusing long index entries, and sorting by the server's default rules.

Manual tests, from December 2026, on one machine with 4 CPU cores and 16 GB of memory that also ran the client. The servers ran in Docker with their default settings, apart from the ICU setup on PostgreSQL 16:

| Test | Result |
|---|---|
| Django (3,031 files, 62,986 symbols), first upload | 14 seconds, PostgreSQL 18 |
| Kubernetes (20,662 files, 277,263 symbols, 1,259,296 relationships), first upload | 77 seconds, 1.2 GB on disk, PostgreSQL 18; row counts match the local index |
| Kubernetes, publish after a one-file change | Under 1 second |
| Kubernetes, one `explore` question in a new process | 6 seconds, or 1.3 with `SYMBOLSPAN_NO_SEARCH_SHIM=1` |
| Server restarted in the middle of the Django upload | The upload finished by itself; symbols, files and every relationship match an undisturbed upload (PostgreSQL 16) |
| A user with `pg_read_all_data` and no other rights | `setup`, `repos` and `explore` work |

Not tested: managed PostgreSQL services, failover to a standby, connection poolers such as PgBouncer, servers on Windows or macOS, many engineers at the same time, and hundreds of repos on one server.

To run the suites yourself:

```bash
npm ci && npm run build
docker run -d --name spannercg-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:5432:5432 postgres:18
export SYMBOLSPAN_POSTGRES_ENDPOINT=localhost:5432 SYMBOLSPAN_POSTGRES_PASSWORD=test
npx vitest run -c vitest.yugabyte.config.ts
docker rm -fv spannercg-pg
```

## What is not tested

This list is about YugabyteDB.

- Nodes on separate machines, or across regions. Every cluster so far ran on one machine.
- More than one YugabyteDB version.
- Managed YugabyteDB (Aeon).
- Many engineers querying at the same time.
- Upstream's long random-failure run (`registry-chaos-omni.test.ts`) on YugabyteDB.
- A real Cloud Spanner instance after the changes made for this backend. Code shared with Spanner is covered by unit tests and by the integration suites on Spanner Omni, which [`ci.yml`](../.github/workflows/ci.yml) runs on two Omni releases.

## Run the tests yourself

You need Docker and Node.js 22.16 or later.

1. Build, and start a cluster of 1 or 3 nodes on ports 5433 to 5435:

   ```bash
   npm ci && npm run build
   scripts/ci/yugabyte-start.sh 2025.2.9.1-b3 3
   export SYMBOLSPAN_YUGABYTE_ENDPOINT=localhost:5433,localhost:5434,localhost:5435
   ```

2. Run the integration suites. They take 5 to 10 minutes, and create and drop only their own `cg-*` databases:

   ```bash
   npx vitest run -c vitest.yugabyte.config.ts
   ```

3. Run the ones that are left out by default:

   ```bash
   # Kill a node under load
   SYMBOLSPAN_YUGABYTE_STOPPABLE_NODE=spannercg-yb3 \
     npx vitest run -c vitest.yugabyte.config.ts __tests__/yugabyte/failover.test.ts

   # More repos
   SYMBOLSPAN_YUGABYTE_MANY_REPOS=300 \
     npx vitest run -c vitest.yugabyte.config.ts __tests__/yugabyte/many-repos.test.ts
   ```

4. Remove the cluster:

   ```bash
   docker rm -fv spannercg-yb1 spannercg-yb2 spannercg-yb3 && docker network rm spannercg-yb
   ```
