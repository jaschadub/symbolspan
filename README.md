<img src="https://raw.githubusercontent.com/jaschadub/symbolspan/main/assets/logo.png" alt="Symbolspan logo" width="96" height="96" />

# Symbolspan

**One shared code graph for your whole team, on the database you choose: Google Cloud Spanner or YugabyteDB.** The platform team indexes each repo once and publishes its graph to one shared database. Every engineer's AI agent then reads that same graph: no local indexing, no per-repo setup. Ask how something works and get the exact source, the call paths, and the blast radius, for repos you cloned and repos you never did.

| Database | Choose it when | Set up |
|---|---|---|
| **Google Cloud Spanner** | Your team is on Google Cloud and wants a managed service. | [Quick start](#get-started) |
| **YugabyteDB** | You want to run it yourself, on any cloud or your own machines, with no Google Cloud account. | [Use YugabyteDB](#use-yugabytedb-instead-of-spanner) |
| **Spanner Omni** | You want Spanner on one machine, for trying it out or working locally. | [Run locally](#run-locally-with-spanner-omni-instead-of-cloud-spanner) |

The commands and agent tools are the same on all three.

Symbolspan is [SpannerCG](https://github.com/cloudspannerecosystem/spannercg) with a choice of database. Spanner support is unchanged and follows upstream. The command is `symbolspan`, and `spannercg` still works as an alias. Settings, config paths and agent tool names keep the `spannercg` name, so existing setups keep working and upstream changes merge cleanly.

<img src="assets/dashboard-repo-details.png" alt="Symbolspan dashboard showing every repo on the shared instance, with one repo's details expanded" width="900" />

## Table of contents

- [The two roles](#the-two-roles)
- [Get started](#get-started)
  - [Install as an agent plugin (recommended for engineers)](#install-as-an-agent-plugin-recommended-for-engineers)
  - [Install the CLI (platform team and other coding agents)](#install-the-cli-platform-team-and-other-coding-agents)
  - [Connect as an individual engineer](#connect-as-an-individual-engineer)
  - [Onboard repos as the platform team](#onboard-repos-as-the-platform-team)
  - [Configure your agents](#configure-your-agents)
  - [Run locally with Spanner Omni instead of Cloud Spanner](#run-locally-with-spanner-omni-instead-of-cloud-spanner)
  - [Use YugabyteDB instead of Spanner](#use-yugabytedb-instead-of-spanner)
- [Documentation](#documentation)
- [Language support](#language-support)
- [License](#license)

## The two roles

Symbolspan serves one shared code graph to a whole team. Which commands you run depends on which side of that graph you're on:

| | Platform team: runs the graph | Individual engineer: uses the graph |
|---|---|---|
| **Goal** | Onboard repos and keep their graphs fresh on the shared instance. | Get accurate answers in your agent about any onboarded repo. |
| **One-time setup** | `symbolspan setup` provisions or verifies the instance. | Install the Symbolspan plugin (or run `symbolspan connect`) to connect to your team's instance. |
| **Per repo** | `census`, then `index` to publish; `sync` to keep fresh. | Nothing. Open the repo; your agent attaches automatically. |
| **Indexing** | Yes, with a SCIP artifact for compiler-verified references. | Never. Reads the published graph. |
| **What's committed** | A small `spannercg.json`: the repo ID and exclude patterns, never cloud coordinates. | Nothing. You clone what the platform team set up. |
| **Main commands** | `setup`, `census`, `index`, `sync`, `repos`, `status --dashboard`, `drop-repo` | `connect`, then `repos` to browse. Your agent does the rest. |

## Get started

Every step is one command plus what you should see. The steps below use Google Cloud Spanner; on YugabyteDB, install the CLI and then follow [Use YugabyteDB instead of Spanner](#use-yugabytedb-instead-of-spanner). Symbolspan runs on Node.js 22.16 or later.

### Install as an agent plugin (recommended for engineers)

If your platform team already runs a shared instance, on Spanner or YugabyteDB, install the Symbolspan plugin in your agent:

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

After installing, ask your agent to **"Set up Symbolspan"** (or invoke `/symbolspan-setup` in Antigravity, `/symbolspan:symbolspan-setup` in Claude Code, or `/skill:symbolspan-setup` in Pi). It asks whether your team uses Google Spanner or YugabyteDB and connects this machine. In sandboxed environments like Codex, run one of these once in your own terminal instead:

```bash
npx -y symbolspan connect                                             # Google Spanner
npx -y symbolspan setup --backend yugabyte --endpoint '<ENDPOINT>'    # YugabyteDB
```

The MCP server picks up the saved connection by itself; no restart is needed.

For tool permissions, team-wide automatic setup, and what the plugin contains, see [Use Symbolspan with your AI agent](using-spannercg.md#install-as-an-agent-plugin-recommended).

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

   If you have upstream's `@google-cloud/spannercg`, uninstall it first: both provide the `spannercg` command, and only `symbolspan` supports YugabyteDB.

3. Confirm that it resolves:

   ```bash
   symbolspan --version
   ```

### Connect as an individual engineer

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

**Note:** That's the whole engineer setup. For agent configuration details, questions across repos, code search in the dashboard, and troubleshooting, see the detailed guide: [Use Symbolspan with your AI agent](using-spannercg.md).

### Onboard repos as the platform team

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

**Note:** These six steps cover one repo's happy path. For syncing from CI, dropping and re-adding repos, monitoring, and troubleshooting, see the detailed guide: [Manage repos on the shared instance](repo-management.md).

### Configure your agents

`symbolspan connect` offers this step at the end. To run it separately:

```bash
symbolspan install
```

The installer lists the detected agents — Claude Code, Cursor, Codex CLI, opencode, Hermes Agent, Gemini CLI, Antigravity, and Kiro — and marks each one configured. Restart your agent session afterward; agents read MCP configuration at session start.

To confirm that it works, ask your agent a "how does X work?" question and check that it calls `spannercg_explore`. One call should answer it.

To remove the server from every agent it was installed into:

```bash
symbolspan uninstall
```

Project graphs and your machine configuration are left untouched. To remove the CLI itself, run `npm uninstall -g symbolspan`.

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

### Use YugabyteDB instead of Spanner

Symbolspan can keep the shared graph in [YugabyteDB](https://github.com/yugabyte/yugabyte-db) through its PostgreSQL-compatible YSQL API. No Google Cloud project or credentials are involved. Tested with YugabyteDB 2025.2 (PostgreSQL 15); earlier versions are not supported.

1. Have a cluster. For a local one:

   ```bash
   docker run -d --name spannercg-yugabyte --hostname yugabyte -p 127.0.0.1:5433:5433 -v spannercg-yugabyte:/root/var \
     yugabytedb/yugabyte:2025.2.9.1-b3 bin/yugabyted start --background=false --callhome=false \
     --tserver_flags=yb_enable_read_committed_isolation=true
   ```

   **Pass `--callhome=false` on every node you start with `yugabyted`**, here and in production. Otherwise its usage report opens a connection to every database every 15 minutes and keeps it. Each repo is a database, so at a few hundred repos no connections are left for anyone else.

2. Point this machine at it (or choose **Use a YugabyteDB cluster** in `symbolspan setup`):

   ```bash
   symbolspan setup --backend yugabyte                          # localhost:5433, user yugabyte
   symbolspan setup --backend yugabyte \
     --endpoint 'postgresql://cg_writer@yb1.example.com:5433,yb2.example.com:5433,yb3.example.com:5433?sslrootcert=/etc/ssl/yb-ca.crt'
   ```

   `setup` creates the `codegraph-registry` catalog database if it is missing and saves the endpoint to `~/.config/spannercg/config.json`.

   On an engineer's machine, run the same command with a read-only user (see **Privileges** below). `symbolspan connect` is for Cloud Spanner only.

3. Add the server to your coding agents with `symbolspan install`.

4. Use every other command as usual: `symbolspan index --store-source`, `sync`, `status`, `drop-repo`, and `spannercg_explore` in your agent.

**Clusters.** List several nodes in the endpoint, separated by commas. Connections are spread over them, and when a node fails the work moves to the others: reads and unfinished transactions are repeated, and a node that stops responding is given up after about 20 seconds. With only one node listed, or behind a load balancer, the same retries apply but there is nowhere else to go until that address answers again. The cluster itself needs a replication factor of 3 to survive losing a node.

**Passwords** are never accepted in the endpoint or saved. Set `SPANNERCG_YUGABYTE_PASSWORD` or `PGPASSWORD`, or use `~/.pgpass`.

**TLS** is off for loopback addresses and `sslmode=verify-full` everywhere else. Override it in the endpoint with `sslmode=disable`, `require`, `verify-ca` or `verify-full`, and name a private CA with `sslrootcert`.

**Privileges.** Each repo gets its own database, so the user that runs `index` needs `CREATEDB`. Engineers need only `CONNECT`, and `SELECT` on the tables. To let `cg_reader` read every repo, including ones added later:

```sql
CREATE ROLE cg_reader LOGIN PASSWORD '...';
GRANT pg_read_all_data TO cg_reader;
```

**CI.** Set these instead of running `setup`, then run `symbolspan sync --store-source` after each merge:

```bash
export SPANNERCG_SPANNER_BACKEND=yugabyte
export SPANNERCG_SPANNER_ENDPOINT='postgresql://cg_writer@yb1.example.com:5433,yb2.example.com:5433'
export SPANNERCG_YUGABYTE_PASSWORD=...   # from your CI's secret store
```

**Differences from Spanner:**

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

## Documentation

The quick start above covers the main path. The guides cover the rest:

- [Manage repos on the shared instance](repo-management.md): onboarding many repos, syncing from CI, dropping and re-adding a repo, the live dashboard, and troubleshooting. For the platform team.
- [Use Symbolspan with your AI agent](using-spannercg.md): agent configuration, questions across repos, code search in the dashboard, and troubleshooting. For every engineer.
- [SCIP build recipes](docs/examples/scip-build-recipes/README.md): how to build compiler-exact index artifacts in CI for each language.
- [Test findings](benchmarks/README.md): what we measured, including that Symbolspan did not save an AI agent tokens or time but did let it answer questions about code it could not fetch, with the data to repeat it. For anyone evaluating it.
- [How the YugabyteDB backend is tested](docs/yugabytedb-testing.md): test suites, failure and scale results, known gaps, and how to run it all. For contributors and anyone evaluating it.
- [Deploy Symbolspan with Terraform](terraform/README.md): Infrastructure as Code for the shared Enterprise instance, catalog database, optional pre-created repo databases, IAM, keyless CI (Workload Identity Federation), and an optional Cloud Run + Cloud Scheduler sync job. For the platform team.

## Language support

Every supported language gets the same treatment: full structural extraction and cross-file resolution into one graph, with no per-language setup.

TypeScript · JavaScript · ArkTS · Python · Go · Rust · Java · C# · VB.NET · PHP · Ruby · C · C++ · CUDA · Objective-C · Metal · Swift · Kotlin · Scala · Dart · Lua · Luau · R · Nix · Erlang · CFML · COBOL · Solidity · Terraform/OpenTofu · Svelte · Vue · Astro · Liquid · Pascal/Delphi

Compiler-verified accuracy through `--scip` is available for TypeScript/JavaScript, Python, Java, Kotlin, C#, Go, Rust, Ruby, and C/C++. Every other language indexes with best-effort reference resolution.

Multi-language repos index into one graph across all their languages. Pass a separate SCIP artifact per language, such as `symbolspan index --scip scip-java.scip --scip scip-python.scip`, so each language gets compiler-verified accuracy.

## License

Licensed under the [MIT License](LICENSE).

Symbolspan is based on and derived from [SpannerCG](https://github.com/cloudspannerecosystem/spannercg) by Google LLC, which is based on and derived from [CodeGraph](https://github.com/colbymchenry/codegraph) by Colby Mchenry, originally released under the MIT License. All copyright notices are preserved in [LICENSE](LICENSE).

## Security & Terms

Eligibility for the [Google Open Source Software Vulnerability Rewards Program](https://bughunters.google.com/open-source-security) is determined by the [Google Open Source Software Vulnerability Reward Program Rules](https://bughunters.google.com/about/rules/open-source/google-open-source-software-vulnerability-reward-program-rules).

Use of Google Cloud Spanner is subject to the [Google Cloud Terms of Service](https://cloud.google.com/terms/).
