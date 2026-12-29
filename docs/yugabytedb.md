# Symbolspan on YugabyteDB

Keep the shared graph in a YugabyteDB cluster you run yourself. Start with the quick start on one machine, then set up [a cluster for your team](#run-yugabytedb-for-your-team).

## Quick start with YugabyteDB

This sets up a one-node [YugabyteDB](https://github.com/yugabyte/yugabyte-db) on your machine, publishes one repo to it and connects your agent. It takes a few minutes and needs Docker and the [CLI](install.md), but no Google Cloud account. If you already have a cluster, skip step 1 and pass its address in step 2. YugabyteDB 2025.2 or later is required.

1. Start YugabyteDB, and wait until it accepts connections (about half a minute after the image has downloaded):

   ```bash
   docker run -d --name symbolspan-yugabyte --hostname yugabyte -p 127.0.0.1:5433:5433 -v symbolspan-yugabyte:/root/var \
     yugabytedb/yugabyte:2025.2.9.1-b3 bin/yugabyted start --background=false --callhome=false \
     --tserver_flags=yb_enable_read_committed_isolation=true
   until docker exec symbolspan-yugabyte bin/ysqlsh -h yugabyte -c 'SELECT 1' >/dev/null 2>&1; do sleep 2; done
   ```

   This cluster doesn't check passwords, so the command makes it reachable from this machine only. For a shared one, see [Run YugabyteDB for your team](#run-yugabytedb-for-your-team).

2. Connect this machine to it. `setup` also creates the catalog database, `codegraph-registry`, if it is missing:

   ```bash
   symbolspan setup --backend yugabyte
   ```

   The output is similar to the following:

   ```
   ┌  Connect this machine to YugabyteDB
   │
   ●  Connected to yugabyte @ localhost:5433 — catalog "codegraph-registry" is ready (0 repositories).
   │
   ●  Saved to ~/.config/symbolspan/config.json.
   │
   └  Ready. Index a repo:  cd <repo> && symbolspan index
   ```

   For a cluster elsewhere, add its address: `--endpoint 'postgresql://<user>@<host>:5433'`.

3. Choose what to index. `census` counts the repo's files and suggests test fixtures to leave out:

   ```bash
   cd your-project
   symbolspan census
   ```

   The output is similar to the following:

   ```
   Backend: yugabyte @ localhost:5433   (machine config from setup)
   ┌  symbolspan census
   │
   ◇  Scanned 149 files
   │
   ◇  What is here ─────────────────────────────────────────────╮
   │                                                            │
   │    149 indexable files · 149 code                          │
   │                                                            │
   │    language        files            SCIP                   │
   │    javascript        142  ████████████  → scip-typescript  │
   │    yaml                7  █             heuristic          │
   │                                                            │
   ├────────────────────────────────────────────────────────────╯
   │
   ●  No fixture directories detected — corpus looks clean.
   │
   ◆  Exclude any other directories?
   │  No
   │
   └  Ready. Build the graph:  symbolspan index --scip <artifact>
   ```

4. Build the graph and publish it. `--store-source` also stores the source text, so that agents can read code from repos they haven't cloned:

   ```bash
   symbolspan index --store-source
   ```

   The output is similar to the following:

   ```
   ◆  Publish this repo's codebase knowledge as "acme/payments-service" (database cg-acme-payments-service)?
   │  Yes
   │
   ◆  Bound — repoId written to symbolspan.json (commit it; corpus settings kept, no cloud coordinates stored)
   ┌  Building codebase knowledge
   │
   ◆  Indexed 149 files
   │
   ●  1,092 symbols, 3,833 relationships in 541ms
   │
   ◆  Remote codebase knowledge: updated 149 files (0 unchanged) in 5.4s
   │
   ◆  Symbol catalog: recorded 149 files (0 unchanged) in 72ms
   │
   └  Done
   ```

   For compiler-exact references, add a [SCIP](https://github.com/scip-code/scip) index from your build with `--scip <file>`. See [SCIP build recipes](examples/scip-build-recipes/README.md).

   To keep source code away from the model instead, see [private mode](../using-symbolspan.md#keep-source-code-away-from-the-model).

5. Add Symbolspan to your coding agents, then restart them:

   ```bash
   symbolspan install
   ```

   Pick your agents and accept the suggested answers, except that you can answer **No** to installing the CLI, which you already have.

   Or install [the plugin](../using-symbolspan.md#install-as-an-agent-plugin-recommended) instead; it uses the connection you saved in step 2.

6. Open the repo in your agent, and ask:

   > "How does a payment request reach the database?"

   The answer quotes the relevant source, the call paths between the symbols, and what depends on them. If your agent uses its generic tools instead, say "use symbolspan" once.

7. Commit the repo ID that `index` wrote. Your teammates' agents use it to find this repo's graph. The file holds no address or password:

   ```bash
   git add symbolspan.json && git commit -m "symbolspan: onboard to shared graph"
   ```

8. Keep it fresh. After changes merge, `sync` transfers only the changed files. Pass `--store-source` here too, or the changed files lose their stored source. To stop passing it, add `"storeSource": true` to `symbolspan.json`:

   ```bash
   symbolspan sync --store-source
   ```

   The output is similar to the following:

   ```
   ◆  Synced 1 changed file
   │
   ●  1 modified — 14 symbols updated in 92ms
   │
   ◆  Remote codebase knowledge: updated 1 file (148 unchanged) in 959ms
   │
   ◆  Symbol catalog: recorded 1 file (148 unchanged) in 57ms
   │
   └  Done
   ```

9. See what's published:

   ```bash
   symbolspan repos                 # list the repos
   symbolspan uses <names...>       # find every use of a name, in all of them
   symbolspan status --dashboard    # serve the dashboard at http://127.0.0.1:7317/
   ```

Repeat steps 3, 4 and 7 for each repo. To remove one, run `symbolspan drop-repo <repo>`. For everything else, see [Manage repos on the shared instance](../repo-management.md).

To remove the trial cluster **and every graph in it**, run `docker rm -f symbolspan-yugabyte && docker volume rm symbolspan-yugabyte`.

## Run YugabyteDB for your team

Symbolspan uses YugabyteDB through its PostgreSQL-compatible YSQL API. It is tested with YugabyteDB 2025.2 (PostgreSQL 15); earlier versions are not supported.

**Start the nodes.** Turn on password checks and encryption (`--secure` for `yugabyted`), and pass `--callhome=false` on every node you start with `yugabyted`. Otherwise its usage report opens a connection to every database every 15 minutes and keeps it. Each repo is a database, so at a few hundred repos no connections are left for anyone else.

**Create two users.** Each repo gets its own database, so the user that runs `index` needs `CREATEDB`. Engineers only read. This lets `cg_reader` read every repo, including ones added later:

```sql
CREATE ROLE cg_writer LOGIN CREATEDB PASSWORD '...';
CREATE ROLE cg_reader LOGIN PASSWORD '...';
GRANT pg_read_all_data TO cg_reader;
```

**Platform team.** Connect with the writing user, then [index your repos](#quick-start-with-yugabytedb) from step 3:

```bash
export SYMBOLSPAN_YUGABYTE_PASSWORD='...'
symbolspan setup --backend yugabyte \
  --endpoint 'postgresql://cg_writer@yb1.example.com:5433,yb2.example.com:5433,yb3.example.com:5433?sslrootcert=/etc/ssl/yb-ca.crt'
```

**Engineers.** Run the same command with `cg_reader`, or ask the agent plugin to "Set up Symbolspan". Keep the password in `~/.pgpass`, or set the variable where your agent starts. Then open an onboarded repo and ask, or name any repo that `symbolspan repos` lists, cloned or not. (`symbolspan connect` is for Google Cloud Spanner only.)

**Clusters.** List several nodes in the endpoint, separated by commas. Connections are spread over them, and when a node fails the work moves to the others: reads and unfinished transactions are repeated, and a node that stops responding is given up after about 20 seconds. With only one node listed, or behind a load balancer, the same retries apply but there is nowhere else to go until that address answers again. The cluster itself needs a replication factor of 3 to survive losing a node.

**Passwords** are never accepted in the endpoint or saved. Set `SYMBOLSPAN_YUGABYTE_PASSWORD` or `PGPASSWORD`, or use `~/.pgpass`. Versions up to 0.1.25 need the variables on this page with `SPANNERCG_` in front instead of `SYMBOLSPAN_`; see [old and new names](../using-symbolspan.md#names-from-before-the-rename).

**TLS** is off for loopback addresses and `sslmode=verify-full` everywhere else. Override it in the endpoint with `sslmode=disable`, `require`, `verify-ca` or `verify-full`, and name a private CA with `sslrootcert`.

**CI.** Set these instead of running `setup`, then run `symbolspan sync --no-local-state --store-source` after each merge. The repo needs its committed `symbolspan.json`:

```bash
export SYMBOLSPAN_SPANNER_BACKEND=yugabyte
export SYMBOLSPAN_SPANNER_ENDPOINT='postgresql://cg_writer@yb1.example.com:5433,yb2.example.com:5433'
export SYMBOLSPAN_YUGABYTE_PASSWORD=...   # from your CI's secret store
```

**Differences from Google Cloud Spanner:**

- A NUL character or an unpaired surrogate in source text is stored as `U+FFFD`, because PostgreSQL text cannot hold them.
- Job history older than 90 days is removed when a writer opens the catalog, not by a background policy.
- The Terraform template covers Google Cloud only.

**Stale links in databases created by 0.1.27 or earlier.** If a role was created, changed or dropped while a repo was first published, YugabyteDB may never run that database's foreign keys. Each later `sync` then leaves links behind from code that changed. To check, run this in the repo's database:

```sql
SELECT relname FROM pg_class WHERE relname IN ('nodes', 'files') AND NOT relhastriggers;
```

No rows means it is fine. Otherwise rebuild the repo with a version after 0.1.27: `symbolspan drop-repo <repo>`, then `symbolspan index`. Newer versions check this when they create a database.

**Sizing.** Each repo is its own database, so the number of repos matters as well as their size. These are measurements from one 3-node cluster holding 353 small and medium repos, so leave headroom:

| Resource | Plan for |
|---|---|
| Master memory (`--memory_limit_hard_bytes` in `--master_flags`) | About 2 MB per repo, on top of 256 MB. Uploads stall when it runs out. |
| Tablet server memory (`--memory_limit_hard_bytes` in `--tserver_flags`) | 1 GB for every 145 repos. YugabyteDB refuses new tables beyond that. |
| Disk | About 40 MB per repo on each node, mostly write-ahead log. Large repos need more. |

[How the backend is tested](yugabytedb-testing.md) has the full results, and lists what has not been tested.

**Large repositories.** The largest one tested is the Linux kernel (72,571 files, 2.1M symbols, 6.7M relationships) on a 3-node cluster sharing one 4-core machine: 28 minutes for the first upload, and 6 seconds to publish a one-file change. By default every new process downloads all symbols to build an exact search index, which took 77 seconds and 1.4 GB of memory for that repository. Set `SYMBOLSPAN_NO_SEARCH_SHIM=1` to search in the database instead (4 seconds); [questions in plain words](../using-symbolspan.md#ask-in-your-own-words) then find the right file less often.

| Variable | Purpose |
|---|---|
| `SYMBOLSPAN_YUGABYTE_POOL_SIZE` | Connections per database and process (default 8). |
| `SYMBOLSPAN_BATCHWRITE_CONCURRENCY` | Batches uploaded at the same time (default 4 on YugabyteDB, at most 32). |
| `SYMBOLSPAN_YUGABYTE_COLOCATION=off` | Give each table its own tablets in databases created from now on, for repos too big for one tablet. |

**Testing.** [How the YugabyteDB backend is tested](yugabytedb-testing.md) has the results so far, what is untested, and how to run the tests.
