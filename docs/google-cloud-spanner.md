# Symbolspan on Google Cloud Spanner

Keep the shared graph in a managed Spanner instance. Engineers [connect](#connect-as-an-individual-engineer) with one command. The platform team [creates the instance and publishes repos](#onboard-repos-as-the-platform-team).

## Connect as an individual engineer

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
   │  symbolspan-reg
   │
   ◇  Checking Google Cloud credentials…
   ◇  Checking access to the remote codebase knowledge…
   │
   ●  Connected — 12 repositories are served from this instance.
   ●  Saved to ~/.config/symbolspan/config.json. Repos that commit a "repoId" now attach automatically.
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

   You get the same kind of answer, for a repo you never checked out. If your agent uses its generic tools instead, say "use symbolspan" once.

**Note:** That's the whole engineer setup. For agent configuration details, questions across repos, code search in the dashboard, and troubleshooting, see the detailed guide: [Use Symbolspan with your AI agent](../using-symbolspan.md).

## Onboard repos as the platform team

1. Provision the shared instance once. Symbolspan runs on a Spanner Enterprise edition instance that autoscales between 1 and 3 nodes (to provision the instance, catalog database, IAM, keyless CI, and an optional scheduled sync job with Terraform instead, see [Deploy Symbolspan with Terraform](../terraform/README.md)):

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
   ◆  Configuration complete — Saved to ~/.config/symbolspan/config.json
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

   Recommended excludes (written to symbolspan.json)
     **/__fixtures__/           −214   test fixtures — snippet/data files that poison name resolution

   To be indexed — 1,268 files across these directories (top 3)
     src                                    1,102
     scripts                                  108
     tools                                     58

   ✓ Added 1 exclude pattern to symbolspan.json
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
   ●  Bound — repoId written to symbolspan.json (commit it; corpus settings kept, no cloud coordinates stored)
   ℹ Corpus: excludes from symbolspan.json (**/__fixtures__/)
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

   **Note:** `symbolspan index` also works without `--scip`; symbol references then resolve by best-effort name matching until you add an artifact. To produce the artifacts, see [SCIP build recipes](examples/scip-build-recipes/README.md).

4. Commit the repo ID that `index` wrote. The committed ID is how engineers get access: when they ask questions in a clone, their coding agent reads it to find the repo's knowledge on the shared instance. The file carries only the repo's name and your corpus settings, never a project, instance, or database name:

   ```bash
   git add symbolspan.json && git commit -m "symbolspan: onboard to shared graph"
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

   <img src="../assets/dashboard.png" alt="Symbolspan status dashboard" width="880" />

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
   │  local symbolspan.json keeps its repoId and excludes —         │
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

**Note:** These steps cover one repo's happy path. For syncing from CI, dropping and re-adding repos, monitoring, and troubleshooting, see the detailed guide: [Manage repos on the shared instance](../repo-management.md).
