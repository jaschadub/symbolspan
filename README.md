<img src="https://raw.githubusercontent.com/jaschadub/symbolspan/main/assets/logo.png" alt="Symbolspan logo" width="96" height="96" />

# Symbolspan

**One shared code graph for your whole team, on the database you choose: YugabyteDB, Google Cloud Spanner or PostgreSQL.** The platform team indexes each repo once and publishes its graph to one shared database. Every engineer's AI agent then reads that same graph: no local indexing, no per-repo setup. Ask how something works and get the exact source, the call paths, and the blast radius, for repos you cloned and repos you never did.

| Database | Choose it when | Set up |
|---|---|---|
| **YugabyteDB** | You want to run it yourself, on any cloud or your own machines, with no Google Cloud account. | [Quick start](#quick-start-with-yugabytedb) |
| **Google Cloud Spanner** | Your team is on Google Cloud and wants a managed service. | [Quick start](#quick-start-with-google-cloud-spanner) |
| **PostgreSQL** | You already run a PostgreSQL server, or want the simplest one to run. | [Quick start](#quick-start-with-postgresql) |
| **Spanner Omni** | You want Spanner on one machine, for trying it out or working locally. | [Run locally](#run-locally-with-spanner-omni-instead-of-cloud-spanner) |

The commands and agent tools are the same on all four.

Symbolspan is [SpannerCG](https://github.com/cloudspannerecosystem/spannercg) with a choice of database. Spanner support is unchanged and follows upstream. The command is `symbolspan`, and `spannercg` still works as an alias. Settings, config paths and agent tool names keep the `spannercg` name, so existing setups keep working and upstream changes merge cleanly.

<img src="assets/dashboard-repo-details.png" alt="Symbolspan dashboard showing every repo on the shared instance, with one repo's details expanded" width="900" />

## What you can do with it

- **Ask how something works.** Your agent gets the relevant source, the call paths and what depends on them. Lookups are short: long functions are cut to the lines that matter, with every cut marked.
- **Find every use of something across all your repos, in one call.** Give a class, function, package, event name or URL path, and get each use by repo, file and line, including code that uses another repo's library. Agents do this by themselves, or run `symbolspan uses <names...>`.
- **Ask about repos you never cloned.** Every question can name another repo on the shared database.
- **Browse code without an agent.** The [dashboard](using-symbolspan.md#search-code-in-the-dashboard) has code search and call graphs.
- **Publish from several machines.** Uploads survive restarts and lost connections, and one that stalls, such as on a laptop that sleeps, cannot damage a newer graph.

Before you choose it to save tokens or time, read [what we measured](benchmarks/README.md): it helps with code your agent cannot fetch and with finding every use across many repos, and in the other tests agents were slower with it.

## Table of contents

- [What you can do with it](#what-you-can-do-with-it)
- [The two roles](#the-two-roles)
- [Get started](#get-started)
  - [Install as an agent plugin (recommended for engineers)](#install-as-an-agent-plugin-recommended-for-engineers)
  - [Install the CLI (platform team and other coding agents)](#install-the-cli-platform-team-and-other-coding-agents)
  - [Quick start with YugabyteDB](#quick-start-with-yugabytedb)
  - [Run YugabyteDB for your team](#run-yugabytedb-for-your-team)
  - [Quick start with Google Cloud Spanner](#quick-start-with-google-cloud-spanner)
    - [Connect as an individual engineer](#connect-as-an-individual-engineer)
    - [Onboard repos as the platform team](#onboard-repos-as-the-platform-team)
  - [Quick start with PostgreSQL](#quick-start-with-postgresql)
  - [Run PostgreSQL for your team](#run-postgresql-for-your-team)
  - [Run locally with Spanner Omni instead of Cloud Spanner](#run-locally-with-spanner-omni-instead-of-cloud-spanner)
  - [Configure your agents](#configure-your-agents)
- [Documentation](#documentation)
- [Language support](#language-support)
- [License](#license)

## The two roles

Symbolspan serves one shared code graph to a whole team. Which commands you run depends on which side of that graph you're on:

| | Platform team: runs the graph | Individual engineer: uses the graph |
|---|---|---|
| **Goal** | Onboard repos and keep their graphs fresh on the shared instance. | Get accurate answers in your agent about any onboarded repo. |
| **One-time setup** | `symbolspan setup` prepares the shared database. | Install the Symbolspan plugin (or the CLI) and connect to your team's database. |
| **Per repo** | `census`, then `index` to publish; `sync` to keep fresh. | Nothing. Open the repo; your agent attaches automatically. |
| **Indexing** | Yes, with a SCIP artifact for compiler-verified references. | Never. Reads the published graph. |
| **What's committed** | A small `spannercg.json`: the repo ID and exclude patterns, never where the database is. | Nothing. You clone what the platform team set up. |
| **Main commands** | `setup`, `census`, `index`, `sync`, `repos`, `status --dashboard`, `drop-repo` | `setup` (YugabyteDB, PostgreSQL) or `connect` (Google Cloud Spanner), then `repos` to browse and `uses` to search every repo. Your agent does the rest. |

## Get started

Symbolspan runs on Node.js 22.16 or later. Start where you are:

- **Your team already runs Symbolspan:** [install the agent plugin](#install-as-an-agent-plugin-recommended-for-engineers).
- **You are trying it out, or setting it up for a team:** [install the CLI](#install-the-cli-platform-team-and-other-coding-agents), then follow the quick start for [YugabyteDB](#quick-start-with-yugabytedb), [Google Cloud Spanner](#quick-start-with-google-cloud-spanner) or [PostgreSQL](#quick-start-with-postgresql).

### Install as an agent plugin (recommended for engineers)

If your platform team already runs a shared instance, on YugabyteDB, Spanner or PostgreSQL, install the Symbolspan plugin in your agent:

- **Antigravity:**

  ```bash
  agy plugin install https://github.com/jaschadub/symbolspan/plugin
  ```

- **Claude Code:**

  ```bash
  claude plugin marketplace add jaschadub/symbolspan
  claude plugin install symbolspan@symbolspan
  ```

- **Codex:**

  ```bash
  codex plugin marketplace add jaschadub/symbolspan
  codex plugin add symbolspan@symbolspan
  ```

- **Cursor, now called Grok Build.** In its terminal agent:

  ```bash
  grok plugin install jaschadub/symbolspan#plugin
  ```

  In the desktop app, copy the plugin into its local plugin folder, then run **Developer: Reload Window**:

  ```bash
  git clone --depth 1 https://github.com/jaschadub/symbolspan
  mkdir -p ~/.cursor/plugins/local && cp -r symbolspan/plugin ~/.cursor/plugins/local/symbolspan
  ```

  On Teams and Enterprise plans, an admin can instead add this repository once for everyone, under **Dashboard → Plugins & MCPs → New marketplace → Import from a repository**.

- **Pi:**

  ```bash
  pi install npm:symbolspan
  ```

After installing, ask your agent to **"Set up Symbolspan"** (or invoke `/symbolspan-setup` in Antigravity, `/symbolspan:symbolspan-setup` in Claude Code, or `/skill:symbolspan-setup` in Pi). It asks which database your team uses and connects this machine. In sandboxed environments like Codex, run one of these once in your own terminal instead:

```bash
npx -y symbolspan setup --backend yugabyte --endpoint '<ENDPOINT>'    # YugabyteDB
npx -y symbolspan connect                                             # Google Spanner
npx -y symbolspan setup --backend postgres --endpoint '<ENDPOINT>'    # PostgreSQL
```

The MCP server picks up the saved connection by itself; no restart is needed.

For tool permissions, team-wide automatic setup, and what the plugin contains, see [Use Symbolspan with your AI agent](using-symbolspan.md#install-as-an-agent-plugin-recommended).

**Using other coding agents, or onboarding repos as the platform team?** Use the CLI installation below instead.

### Install the CLI (platform team and other coding agents)

Platform teams onboarding repositories (`setup`, `census`, `index`, `sync`) — as well as engineers using other coding agents — should install the CLI globally:

1. Check your Node.js version:

   ```bash
   node --version
   ```

   If the version is below 22.16, install Node.js LTS:

   ```bash
   nvm install --lts && nvm use --lts
   ```

   With Homebrew, run `brew install node` (or `brew upgrade node`) instead.

2. Install the CLI:

   ```bash
   npm i -g symbolspan
   ```

   If you have upstream's `@google-cloud/spannercg`, uninstall it first: both provide the `spannercg` command, and only `symbolspan` supports YugabyteDB and PostgreSQL.

3. Confirm that it resolves:

   ```bash
   symbolspan --version
   ```

### Quick start with YugabyteDB

This sets up a one-node [YugabyteDB](https://github.com/yugabyte/yugabyte-db) on your machine, publishes one repo to it and connects your agent. It takes a few minutes and needs Docker and the [CLI](#install-the-cli-platform-team-and-other-coding-agents), but no Google Cloud account. If you already have a cluster, skip step 1 and pass its address in step 2. YugabyteDB 2025.2 or later is required.

1. Start YugabyteDB, and wait until it accepts connections (about half a minute after the image has downloaded):

   ```bash
   docker run -d --name spannercg-yugabyte --hostname yugabyte -p 127.0.0.1:5433:5433 -v spannercg-yugabyte:/root/var \
     yugabytedb/yugabyte:2025.2.9.1-b3 bin/yugabyted start --background=false --callhome=false \
     --tserver_flags=yb_enable_read_committed_isolation=true
   until docker exec spannercg-yugabyte bin/ysqlsh -h yugabyte -c 'SELECT 1' >/dev/null 2>&1; do sleep 2; done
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
   ●  Saved to ~/.config/spannercg/config.json.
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
   ◆  Bound — repoId written to spannercg.json (commit it; corpus settings kept, no cloud coordinates stored)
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

   For compiler-exact references, add a [SCIP](https://github.com/scip-code/scip) index from your build with `--scip <file>`. See [SCIP build recipes](docs/examples/scip-build-recipes/README.md).

   To keep source code away from the model instead, see [private mode](using-symbolspan.md#keep-source-code-away-from-the-model).

5. Add Symbolspan to your coding agents, then restart them:

   ```bash
   symbolspan install
   ```

   Pick your agents and accept the suggested answers, except that you can answer **No** to installing the CLI, which you already have.

   Or install [the plugin](#install-as-an-agent-plugin-recommended-for-engineers) instead; it uses the connection you saved in step 2.

6. Open the repo in your agent, and ask:

   > "How does a payment request reach the database?"

   The answer quotes the relevant source, the call paths between the symbols, and what depends on them. If your agent uses its generic tools instead, say "use spannercg" once.

7. Commit the repo ID that `index` wrote. Your teammates' agents use it to find this repo's graph. The file holds no address or password:

   ```bash
   git add spannercg.json && git commit -m "spannercg: onboard to shared graph"
   ```

8. Keep it fresh. After changes merge, `sync` transfers only the changed files. Pass `--store-source` here too, or the changed files lose their stored source. To stop passing it, add `"storeSource": true` to `spannercg.json`:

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

Repeat steps 3, 4 and 7 for each repo. To remove one, run `symbolspan drop-repo <repo>`. For everything else, see [Manage repos on the shared instance](repo-management.md).

To remove the trial cluster **and every graph in it**, run `docker rm -f spannercg-yugabyte && docker volume rm spannercg-yugabyte`.

### Run YugabyteDB for your team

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
export SPANNERCG_YUGABYTE_PASSWORD='...'
symbolspan setup --backend yugabyte \
  --endpoint 'postgresql://cg_writer@yb1.example.com:5433,yb2.example.com:5433,yb3.example.com:5433?sslrootcert=/etc/ssl/yb-ca.crt'
```

**Engineers.** Run the same command with `cg_reader`, or ask the agent plugin to "Set up Symbolspan". Keep the password in `~/.pgpass`, or set the variable where your agent starts. Then open an onboarded repo and ask, or name any repo that `symbolspan repos` lists, cloned or not. (`symbolspan connect` is for Google Cloud Spanner only.)

**Clusters.** List several nodes in the endpoint, separated by commas. Connections are spread over them, and when a node fails the work moves to the others: reads and unfinished transactions are repeated, and a node that stops responding is given up after about 20 seconds. With only one node listed, or behind a load balancer, the same retries apply but there is nowhere else to go until that address answers again. The cluster itself needs a replication factor of 3 to survive losing a node.

**Passwords** are never accepted in the endpoint or saved. Set `SPANNERCG_YUGABYTE_PASSWORD` (version 0.1.22 or later) or `PGPASSWORD`, or use `~/.pgpass`.

**TLS** is off for loopback addresses and `sslmode=verify-full` everywhere else. Override it in the endpoint with `sslmode=disable`, `require`, `verify-ca` or `verify-full`, and name a private CA with `sslrootcert`.

**CI.** Set these instead of running `setup`, then run `symbolspan sync --no-local-state --store-source` after each merge. The repo needs its committed `spannercg.json`:

```bash
export SPANNERCG_SPANNER_BACKEND=yugabyte
export SPANNERCG_SPANNER_ENDPOINT='postgresql://cg_writer@yb1.example.com:5433,yb2.example.com:5433'
export SPANNERCG_YUGABYTE_PASSWORD=...   # from your CI's secret store
```

**Differences from Google Cloud Spanner:**

- A NUL character or an unpaired surrogate in source text is stored as `U+FFFD`, because PostgreSQL text cannot hold them.
- Job history older than 90 days is removed when a writer opens the catalog, not by a background policy.
- The Terraform template covers Google Cloud only.

**Sizing.** Each repo is its own database, so the number of repos matters as well as their size. These are measurements from one 3-node cluster holding 353 small and medium repos, so leave headroom:

| Resource | Plan for |
|---|---|
| Master memory (`--memory_limit_hard_bytes` in `--master_flags`) | About 2 MB per repo, on top of 256 MB. Uploads stall when it runs out. |
| Tablet server memory (`--memory_limit_hard_bytes` in `--tserver_flags`) | 1 GB for every 145 repos. YugabyteDB refuses new tables beyond that. |
| Disk | About 40 MB per repo on each node, mostly write-ahead log. Large repos need more. |

[How the backend is tested](docs/yugabytedb-testing.md) has the full results, and lists what has not been tested.

**Large repositories.** The largest one tested is the Linux kernel (72,571 files, 2.1M symbols, 6.7M relationships) on a 3-node cluster sharing one 4-core machine: 28 minutes for the first upload, and 6 seconds to publish a one-file change. By default every new process downloads all symbols to build an exact search index, which took 77 seconds and 1.4 GB of memory for that repository. Set `SPANNERCG_NO_SEARCH_SHIM=1` to search in the database instead (4 seconds); results may be ranked slightly differently.

| Variable | Purpose |
|---|---|
| `SPANNERCG_YUGABYTE_POOL_SIZE` | Connections per database and process (default 8). |
| `SPANNERCG_BATCHWRITE_CONCURRENCY` | Batches uploaded at the same time (default 4 on YugabyteDB, at most 32). |
| `SPANNERCG_YUGABYTE_COLOCATION=off` | Give each table its own tablets in databases created from now on, for repos too big for one tablet. |

**Testing.** [How the YugabyteDB backend is tested](docs/yugabytedb-testing.md) has the results so far, what is untested, and how to run the tests.

### Quick start with Google Cloud Spanner

#### Connect as an individual engineer

Your platform team has onboarded the repos. Your whole setup is one command.

1. Sign in to Google Cloud, then connect this machine. Get the project, instance, and registry database names from your platform team, who also grants you the `roles/spanner.databaseReader` role on the instance:

   ```bash
   gcloud auth application-default login
   symbolspan connect
   ```

   The output is similar to the following. Your answers follow the `│` marks:

   ```
   ┌  Connect this machine to your team's remote codebase knowledge
   │
   ◆  Google Cloud project id
   │  acme-prod
   │
   ◆  Spanner instance id
   │  spanner-code-knowledge
   │
   ◆  Registry database name
   │  spannercg-reg
   │
   ◇  Checking Google Cloud credentials…
   ◇  Checking access to the remote codebase knowledge…
   │
   ●  Connected — 12 repositories are served from this instance.
   ●  Saved to ~/.config/spannercg/config.json. Repos that commit a "repoId" now attach automatically.
   │
   ◆  Add the symbolspan server to your coding agents now?
   │  Yes
   │
   └  Done — open any onboarded repo in your agent and just ask.
   ```

2. Open an onboarded repo in your coding agent's workspace (Claude Code, Cursor, and others), and ask:

   > "How does a payment request reach the database?"

   The answer quotes the relevant source, the call paths between the symbols, and what depends on them. In a repo that isn't onboarded, the agent falls back to its built-in tools.

3. Ask about repos you haven't cloned. List what the instance serves:

   ```bash
   symbolspan repos
   ```

   The output is similar to the following:

   ```
   Repos on instance spanner-code-knowledge:

     acme/payments-service · 6787b7c5 · java, python
     acme/checkout-web · 9f8e7d6c · typescript
     acme/inventory · 55aa01b2 · go
   ```

   Name any of them in your question:

   > "In `acme/inventory`, how does a stock reservation get released when an order is cancelled?"

   You get the same kind of answer, for a repo you never checked out. If your agent uses its generic tools instead, say "use spannercg" once.

**Note:** That's the whole engineer setup. For agent configuration details, questions across repos, code search in the dashboard, and troubleshooting, see the detailed guide: [Use Symbolspan with your AI agent](using-symbolspan.md).

#### Onboard repos as the platform team

1. Provision the shared instance once. Symbolspan runs on a Spanner Enterprise edition instance that autoscales between 1 and 3 nodes (to provision the instance, catalog database, IAM, keyless CI, and an optional scheduled sync job with Terraform instead, see [Deploy Symbolspan with Terraform](terraform/README.md)):

   ```bash
   gcloud auth application-default login
   symbolspan setup
   ```

   The output is similar to the following. Your answers follow the `│` marks:

   ```
   ┌  symbolspan setup
   │
   ◆  What do you want to do?
   │  Provision or manage the shared instance
   │
   ◇  Checking gcloud credentials…
   ●  Signed in as you@acme.com
   │
   ◆  GCP project
   │  acme-prod
   │
   ◆  Spanner instance
   │  Create "spanner-code-knowledge"   (Enterprise · autoscales 1–3 nodes · recommended)
   │
   ◆  Region config
   │  regional-us-central1
   │
   ◆  Create "spanner-code-knowledge" in acme-prod (regional-us-central1)?
   │  Yes
   │
   ◇  Creating "spanner-code-knowledge"…
   ●  Created "spanner-code-knowledge" ✓
   │
   ◆  Configuration complete — Saved to ~/.config/spannercg/config.json
   │
   └  Ready. Onboard a repo:  cd <repo> && symbolspan census  then  symbolspan index --scip <artifact>
   ```

2. Scope the corpus before you index. `census` classifies the repo's files and excludes the test fixtures that would degrade answer accuracy:

   ```bash
   cd your-project
   symbolspan census
   ```

   The output is similar to the following:

   ```
   Backend: instance spanner-code-knowledge   (machine config from setup)
   Census — ~/code/payments-service
     1,482 indexable files · 1,210 code · 214 fixtures · 58 generated

     language        files            SCIP
     java              861  ████████░░░░  → scip-java
     python            621  █████░░░░░░░  → scip-python

   Recommended excludes (written to spannercg.json)
     **/__fixtures__/           −214   test fixtures — snippet/data files that poison name resolution

   To be indexed — 1,268 files across these directories (top 3)
     src                                    1,102
     scripts                                  108
     tools                                     58

   ✓ Added 1 exclude pattern to spannercg.json
   ```

3. Build the graph and publish it. Use [SCIP](https://github.com/scip-code/scip) indexes from your CI build; they make symbol references compiler-exact. Pass one `--scip` per compiler toolchain:

   ```bash
   symbolspan index --scip ci-artifacts/scip-java.scip --scip ci-artifacts/scip-python.scip
   ```

   The output is similar to the following:

   ```
   ℹ Backend: instance spanner-code-knowledge · project acme-prod   (machine config from setup)
   ◆  Publish this repo's codebase knowledge as "acme/payments-service" (database cg-acme-payments-service)?
   │  Yes
   │
   ●  Bound — repoId written to spannercg.json (commit it; corpus settings kept, no cloud coordinates stored)
   ℹ Corpus: excludes from spannercg.json (**/__fixtures__/)
   ┌  Building codebase knowledge
   │
   ◆  Indexed 1,268 files
   │
   ●  18,450 symbols, 61,204 relationships in 24s
   │
   ◆  Remote codebase knowledge: updated 1,268 files (0 unchanged) in 41s
   │
   ◆  Symbol catalog: recorded 1,268 files (0 unchanged) in 6s
   │
   └  Done
   ```

   **Note:** `symbolspan index` also works without `--scip`; symbol references then resolve by best-effort name matching until you add an artifact. To produce the artifacts, see [SCIP build recipes](docs/examples/scip-build-recipes/README.md).

4. Commit the repo ID that `index` wrote. The committed ID is how engineers get access: when they ask questions in a clone, their coding agent reads it to find the repo's knowledge on the shared instance. The file carries only the repo's name and your corpus settings, never a project, instance, or database name:

   ```bash
   git add spannercg.json && git commit -m "spannercg: onboard to shared graph"
   ```

   Repeat `census` and `index` for each repo. They all share the one instance, and engineers reach any of them by name.

5. Keep it fresh. After changes merge, sync transfers only the changed files:

   ```bash
   symbolspan sync
   ```

   The output is similar to the following:

   ```
   ┌  Syncing codebase knowledge
   │
   ◆  Synced 3 changed files
   │
   ●  3 modified — 41 symbols updated in 1.2s
   │
   └  Done
   ```

6. See the instance. List what's indexed:

   ```bash
   symbolspan repos
   ```

   The output is similar to the following:

   ```
   Repos on instance spanner-code-knowledge:

     acme/payments-service · 6787b7c5 · java, python
     acme/checkout-web · 9f8e7d6c · typescript
     acme/inventory · 55aa01b2 · go
   ```

   To watch it live instead, start the dashboard:

   ```bash
   symbolspan status --dashboard
   ```

   The output is `Symbolspan status dashboard is live at http://127.0.0.1:7317/`. The page refreshes itself:

   <img src="assets/dashboard.png" alt="Symbolspan status dashboard" width="880" />

7. Remove a repo when its graph is no longer needed:

   ```bash
   symbolspan drop-repo acme/payments-service
   ```

   The command shows what it will delete and asks you to type the repo ID to confirm. Pass `--yes` in scripts. The output is similar to the following:

   ```
   ┌  Deleting the remote codebase knowledge for "acme/payments-service"
   │
   ◇  This deletes ────────────────────────────────────────────────╮
   │                                                               │
   │  graph database   cg-acme-payments-service                    │
   │  registry rows    1,268 files · 18,450 defs · 61,204 refs     │
   │  last indexed     6787b7c5fb4b                                │
   │  local spannercg.json keeps its repoId and excludes —         │
   │  a re-index reuses them                                       │
   │                                                               │
   │  Attached readers lose access until the repo is re-indexed.   │
   │                                                               │
   ├───────────────────────────────────────────────────────────────╯
   │
   ●  registry: repo record removed
   │
   ●  graph: database cg-acme-payments-service dropped
   │
   ◆  Kept your corpus settings (1 exclude pattern) — a re-index will use them.
   │
   └  Re-index anytime:  symbolspan index
   ```

**Note:** These steps cover one repo's happy path. For syncing from CI, dropping and re-adding repos, monitoring, and troubleshooting, see the detailed guide: [Manage repos on the shared instance](repo-management.md).

### Quick start with PostgreSQL

Symbolspan works with PostgreSQL 14 or later, your own server or a managed one.

1. Start a server and wait until it accepts connections, or skip this step if you have one. This one is for trying it out, and is reachable from this machine only:

   ```bash
   docker run -d --name spannercg-postgres -e POSTGRES_PASSWORD=change-me \
     -p 127.0.0.1:5432:5432 -v spannercg-postgres:/var/lib/postgresql postgres:18
   until docker exec spannercg-postgres pg_isready -h 127.0.0.1 >/dev/null 2>&1; do sleep 1; done
   ```

2. Connect this machine to it. `setup` also creates the catalog database, `codegraph-registry`, if it is missing:

   ```bash
   export SPANNERCG_POSTGRES_PASSWORD=change-me
   symbolspan setup --backend postgres
   ```

   The output is similar to the following:

   ```
   ┌  Connect this machine to PostgreSQL
   │
   ●  Connected to postgres @ localhost:5432 — catalog "codegraph-registry" is ready (0 repositories).
   │
   ●  Saved to ~/.config/spannercg/config.json.
   │
   └  Ready. Index a repo:  cd <repo> && symbolspan index
   ```

   For a server elsewhere, add its address: `--endpoint 'postgresql://<user>@<host>:5432'`.

3. Save the password where your agent can read it too. The `export` above only reaches programs started from that terminal:

   ```bash
   echo 'localhost:5432:*:postgres:change-me' >> ~/.pgpass && chmod 600 ~/.pgpass
   ```

4. Index a repo and connect your agent: follow the YugabyteDB quick start [from step 3](#quick-start-with-yugabytedb). Everything after the connection is the same.

To remove the trial server **and every graph in it**, run `docker rm -f spannercg-postgres && docker volume rm spannercg-postgres`.

### Run PostgreSQL for your team

**Create two users.** Each repo gets its own database, so the user that runs `index` needs `CREATEDB`. Engineers only read. This lets `cg_reader` read every database on the server, including repos added later, so use a server that holds nothing else private:

```sql
CREATE ROLE cg_writer LOGIN CREATEDB PASSWORD '...';
CREATE ROLE cg_reader LOGIN PASSWORD '...';
GRANT pg_read_all_data TO cg_reader;
```

**Platform team.** Connect with the writing user first, because `setup` creates the catalog. Then [index your repos](#quick-start-with-yugabytedb) from step 3:

```bash
export SPANNERCG_POSTGRES_PASSWORD='...'
symbolspan setup --backend postgres \
  --endpoint 'postgresql://cg_writer@db.example.com:5432?sslrootcert=/etc/ssl/db-ca.crt'
```

**Engineers.** Run the same command with `cg_reader`, or ask the agent plugin to "Set up Symbolspan". Keep the password in `~/.pgpass`, or set the variable where your agent starts. Then open an onboarded repo and ask, or name any repo that `symbolspan repos` lists. (`symbolspan connect` is for Google Cloud Spanner only.)

**Address.** List one host. Standby servers refuse writes, so with replication use the address that follows the primary. Connect to PostgreSQL directly: connection poolers such as PgBouncer have not been tested.

**Passwords** are never accepted in the endpoint or saved. Set `SPANNERCG_POSTGRES_PASSWORD` or `PGPASSWORD`, or use `~/.pgpass`.

**TLS** is off for loopback addresses and `sslmode=verify-full` everywhere else. Managed services often use their own certificate authority: download its certificate and name it with `sslrootcert`, as above. `sslmode=disable`, `require` and `verify-ca` work too.

**CI.** Set these instead of running `setup`, then run `symbolspan sync --no-local-state --store-source` after each merge. The repo needs its committed `spannercg.json`:

```bash
export SPANNERCG_SPANNER_BACKEND=postgres
export SPANNERCG_SPANNER_ENDPOINT='postgresql://cg_writer@db.example.com:5432'
export SPANNERCG_POSTGRES_PASSWORD=...   # from your CI's secret store
```

**Connections.** A process opens up to 8 per database it works with, and PostgreSQL allows 100 in total by default. For a busy team raise `max_connections`, or lower `SPANNERCG_POSTGRES_POOL_SIZE`. A client that finds the server full waits up to 30 seconds for a free connection.

**Large repositories.** The largest one tested is Kubernetes (20,662 files, 277,263 symbols): 77 seconds for the first upload and 1.2 GB on disk, on one 4-core machine. By default every new process downloads all symbols to build an exact search index. With `SPANNERCG_NO_SEARCH_SHIM=1` it searches in the database instead, which cut one question in a new process from 6 seconds to 1.3; results may be ranked slightly differently.

The [differences from Google Cloud Spanner](#run-yugabytedb-for-your-team) listed for YugabyteDB apply here too. Managed services, failover to a standby and hundreds of repos on one server have not been tested. [How the backend is tested](docs/yugabytedb-testing.md#postgresql) has the results.

### Run locally with Spanner Omni instead of Cloud Spanner

To run Symbolspan entirely on your own machine without a Google Cloud project, `gcloud`, or ADC credentials, use **Spanner Omni** in Docker (see the [Spanner Omni setup guide](https://docs.cloud.google.com/spanner-omni/setup) and [editions and licensing overview](https://docs.cloud.google.com/spanner-omni/editions-overview)). Spanner Omni mode is intended for local single-machine experimentation and development; for shared team or enterprise production deployments, use Google Cloud Spanner:

1. Start the local Spanner Omni container with `--network host`, `--cpus=4`, and a named Docker volume (`-v spannercg-omni:/spanner`) so your catalog and graph databases persist across container restarts:

   ```bash
   docker run -d --name spannercg-omni --network host --cpus=4 -v spannercg-omni:/spanner \
     us-docker.pkg.dev/spanner-omni/images/spanner-omni:2026.r4-lts.1 start-single-server
   ```

   **Platform & resource notes:**
   - **Linux `x86_64`:** Run the `docker run` command above directly. Spanner Omni's `start-single-server` mode binds its internal and gRPC API services strictly to loopback (`127.0.0.1:15000`), so `--network host` is required (`-p 15000:15000` bridge forwarding cannot reach loopback inside the container).
   - **macOS:** See the [Spanner Omni setup documentation](https://docs.cloud.google.com/spanner-omni/setup). If you run the container under Docker Desktop, host networking (opt-in, Docker Desktop 4.34+: **Settings -> Resources -> Network -> Enable host networking**) is required.
   - **CPU & memory sizing:** The example above uses `--cpus=4` (Spanner Omni recommends 4 GB of RAM per vCPU, or 16 GB at `--cpus=4`; use `--cpus=2` on memory-constrained workstations). For edition and licensing details, see the [Spanner Omni editions overview](https://docs.cloud.google.com/spanner-omni/editions-overview).

2. Configure this machine for local Spanner Omni (or run `symbolspan setup` interactively and choose **Use local Spanner Omni**):

   ```bash
   # Default local Spanner Omni gRPC port (localhost:15000)
   symbolspan setup --backend omni

   # Or specify a custom local loopback port (for example, localhost:15001)
   symbolspan setup --backend omni --endpoint localhost:15001
   ```

   `setup` verifies that the target endpoint is healthy (`SERVING`), bootstraps the local `codegraph-registry` catalog database, saves `{ "backend": "omni", "endpoint": "localhost:15000", "registryDatabase": "codegraph-registry" }` (or your custom `--endpoint`) to `~/.config/spannercg/config.json`, and offers to wire MCP into your local coding agents. To switch an already-configured machine to a different local port later, pass `--reconfigure` (for example, `symbolspan setup --backend omni --endpoint localhost:15001 --reconfigure`).

3. Index and manage repositories locally on your machine:

   ```bash
   cd your-project
   symbolspan census
   symbolspan index --store-source
   ```

   From then on, `symbolspan sync`, `symbolspan repos`, `symbolspan status --dashboard`, `symbolspan drop-repo`, and `spannercg_explore` in your coding agent all work against `omni @ localhost:15000`.
   - **Note on `drop-repo` with Spanner Omni:** Because Spanner Omni executes `DropDatabase` lazily in the background, `symbolspan drop-repo` verifies that the wiped database is clean and retains an empty database shell (`graph: verified clean (<db> — empty database shell kept for re-index on Omni)`) so an immediate `symbolspan index` on the same repo can re-index cleanly without racing a background drop.
   - **Note for Symbolspan contributors:** Running the `*-omni.test.ts` integration suites against a local container (`SPANNERCG_OMNI_ENDPOINT=127.0.0.1:15000`) creates and drops only run-scoped temporary databases (`cg-*`) in `afterAll`, leaving your local `codegraph-registry` and indexed repos untouched.

### Configure your agents

`symbolspan connect` offers this step at the end. On YugabyteDB or PostgreSQL, or to run it separately:

```bash
symbolspan install
```

The installer lists the detected agents — Claude Code, Cursor, Codex CLI, opencode, Hermes Agent, Gemini CLI, Antigravity, Kiro, and Pi — and marks each one configured. Restart your agent session afterward; agents read MCP configuration at session start.

To confirm that it works, ask your agent a "how does X work?" question and check that it calls `spannercg_explore`. One call should answer it.

To remove the server from every agent it was installed into:

```bash
symbolspan uninstall
```

Project graphs and your machine configuration are left untouched. To remove the CLI itself, run `npm uninstall -g symbolspan`.

## Documentation

The quick start above covers the main path. The guides cover the rest:

- [Manage repos on the shared instance](repo-management.md): onboarding many repos, syncing from CI, upgrading, dropping and re-adding a repo, the live dashboard, and troubleshooting. For the platform team.
- [Use Symbolspan with your AI agent](using-symbolspan.md): agent configuration, questions across repos, finding every use of a name, code search in the dashboard, and troubleshooting. For every engineer.
- [SCIP build recipes](docs/examples/scip-build-recipes/README.md): how to build compiler-exact index artifacts in CI for each language.
- [Test findings](benchmarks/README.md): what we measured, including that Symbolspan did not save an AI agent tokens or time but did let it answer questions about code it could not fetch, with the data to repeat it. For anyone evaluating it.
- [How the YugabyteDB and PostgreSQL backends are tested](docs/yugabytedb-testing.md): test suites, failure and scale results, known gaps, and how to run it all. For contributors and anyone evaluating it.
- [Deploy Symbolspan with Terraform](terraform/README.md): Infrastructure as Code for the shared Spanner Enterprise instance, catalog database, optional pre-created repo databases, IAM, keyless CI (Workload Identity Federation), and an optional Cloud Run + Cloud Scheduler sync job. For the platform team.

## Language support

Every supported language gets the same treatment: full structural extraction and cross-file resolution into one graph, with no per-language setup.

TypeScript · JavaScript · ArkTS · Python · Go · Rust · Java · C# · VB.NET · PHP · Ruby · C · C++ · CUDA · Objective-C · Metal · Swift · Kotlin · Scala · Dart · Lua · Luau · R · Nix · Erlang · CFML · COBOL · Solidity · Terraform/OpenTofu · Svelte · Vue · Astro · Liquid · Pascal/Delphi

Compiler-verified accuracy through `--scip` is available for TypeScript/JavaScript, Python, Java, Kotlin, C#, Go, Rust, Ruby, and C/C++. Every other language indexes with best-effort reference resolution.

Multi-language repos index into one graph across all their languages. Pass a separate SCIP artifact per language, such as `symbolspan index --scip scip-java.scip --scip scip-python.scip`, so each language gets compiler-verified accuracy.

## License

Licensed under the [MIT License](LICENSE).

Symbolspan is based on and derived from [SpannerCG](https://github.com/cloudspannerecosystem/spannercg) by Google LLC, which is based on and derived from [CodeGraph](https://github.com/colbymchenry/codegraph) by Colby Mchenry, originally released under the MIT License. All copyright notices are preserved in [LICENSE](LICENSE).

## Terms

Use of Google Cloud Spanner is subject to the [Google Cloud Terms of Service](https://cloud.google.com/terms/).
