---
name: symbolspan-setup
description: >-
  Walk the user through one-time Symbolspan setup for this machine: check
  Node.js, connect to the team's code graph on YugabyteDB, Google Spanner or PostgreSQL,
  and verify the live connection via `symbolspan_list_repos`. Use whenever a
  symbolspan tool reports the machine is not configured or connected, or when
  the user asks to set up, connect, or reconfigure Symbolspan.
license: MIT
---

# Symbolspan one-time setup

Guide the user through connecting this machine to their Symbolspan database. Run the steps in order and stop if a prerequisite is missing.

Up to version 0.1.25 the MCP tools were called `spannercg_…` instead of `symbolspan_…`, and the config directory `~/.config/spannercg` instead of `~/.config/symbolspan`. An existing `~/.config/spannercg` stays in use. Use the tool names in your tool list.

## Step 1 — Check Node.js

```bash
node --version
```

Symbolspan requires Node.js `>= 22.16.0` (or `>= 24.0.0`). If the version is older or `node` is missing, tell the user to upgrade (for example with `nvm install --lts` or `brew upgrade node`) and stop until it is available.

## Step 2 — Choose the database

Ask the user which database holds their team's code graph (unless they already told you):
- **YugabyteDB cluster or PostgreSQL server** (no Google Cloud project needed) — go to Step 3B.
- **Shared Google Cloud Spanner instance** — go to Step 3A.
- **Local Spanner Omni container** on this machine (no Google Cloud project needed) — go to Step 3C.

## Step 3A — Connect to a shared Google Cloud Spanner instance

1. **Check `gcloud` and Application Default Credentials (ADC):**

   ```bash
   gcloud --version >/dev/null 2>&1 && echo "GCLOUD_OK" || echo "GCLOUD_MISSING"
   gcloud auth application-default print-access-token >/dev/null 2>&1 && echo "ADC_OK" || echo "ADC_MISSING"
   ```

   Never print raw access tokens.
   - If `GCLOUD_MISSING`: point the user to https://cloud.google.com/sdk/docs/install and stop until installed.
   - If `ADC_MISSING`: explain that a browser sign-in will open, then run `gcloud auth application-default login` (or `gcloud auth application-default login --no-launch-browser` in headless/SSH sessions).

2. **Collect connection details:**
   Check the current default project so the user can confirm or override it:

   ```bash
   gcloud config get-value project 2>/dev/null
   ```

   Ask the user for:
   - **Google Cloud project ID**
   - **Spanner instance ID**
   - **Registry database name** *(leave unset by default — only needed if your platform team provisioned the Symbolspan catalog database under a custom name instead of the default `codegraph-registry`, for example when sharing an existing instance or running multiple isolated catalogs)*

   Do not guess the Spanner instance ID if the user has not provided it.

3. **Save and verify the connection:**

   ```bash
   npx -y symbolspan@0.1.25 connect \
     --project "<PROJECT_ID>" \
     --instance "<INSTANCE_ID>"
   ```

   By default, omit `--registry-db` — Symbolspan uses the default catalog database (`codegraph-registry`) automatically. Only append `--registry-db "<REGISTRY_DB>"` when the platform team configured a custom catalog database name on the instance.

   Passing `--project` and `--instance` runs non-interactively: it verifies read access against the Spanner registry, writes `~/.config/symbolspan/config.json` (coordinates only, never credentials), and leaves your agent's plugin configuration untouched.

   - **Sandboxed agents (such as Codex):** if the sandbox blocks writing to `~/.config/symbolspan/config.json`, give the user the exact command above to run once in their own terminal.
   - **Permission errors:** if `connect` reports `PERMISSION_DENIED`, tell the user to request `roles/spanner.databaseReader` on the Spanner instance from their platform team.

## Step 3B — Connect to a YugabyteDB cluster or PostgreSQL server

The steps show YugabyteDB. For PostgreSQL, use `--backend postgres`, port `5432` and `SYMBOLSPAN_POSTGRES_PASSWORD` instead, and give one host only.

1. **Ask for the endpoint:** `host:5433`, or `postgresql://USER@host1:5433,host2:5433` for several nodes. Do not guess it. Without one, setup uses `localhost:5433` and the user `yugabyte` (PostgreSQL: `localhost:5432` and `postgres`).

2. **Password:** never put it in the endpoint, and never ask the user to paste it into the chat. If the server needs one, ask the user to add a line `HOST:5433:*:USER:PASSWORD` for each node to `~/.pgpass` themselves, then run `chmod 600 ~/.pgpass`. The `SYMBOLSPAN_YUGABYTE_PASSWORD` environment variable also works, but only if the agent itself was started with it set. Symbolspan 0.1.25 and earlier know this variable, and the PostgreSQL one, only with `SPANNERCG_` in front instead of `SYMBOLSPAN_`.

3. **Save and verify the connection:**

   ```bash
   npx -y symbolspan@0.1.25 setup --backend yugabyte --endpoint '<ENDPOINT>'
   ```

   This opens the catalog database (`codegraph-registry`), creates it if it is missing, and writes `~/.config/symbolspan/config.json` (never the password). Append `--registry-db "<REGISTRY_DB>"` only when the platform team chose another catalog name.

   - **Sandboxed agents (such as Codex):** if the sandbox blocks the network or writing the config file, give the user the exact command above to run once in their own terminal.
   - **TLS:** it is off for local addresses and fully verified for all others. For a private CA, add `?sslrootcert=/path/to/ca.crt` to the endpoint.
   - **Permission errors:** engineers need `CONNECT` on the `codegraph-registry` and `cg-*` databases and `SELECT` on their tables; the `pg_read_all_data` role covers the tables of every repository. If the catalog does not exist yet, `setup` must first be run by a user with `CREATEDB`. Tell the user to ask their platform team.

## Step 3C — Connect to local Spanner Omni

1. Verify a local Spanner Omni container is running (default loopback endpoint `localhost:15000`). If the user has not started one yet, share the setup command from the Symbolspan README:

   ```bash
   docker run -d --name spannercg-omni --network host --cpus=4 -v spannercg-omni:/spanner \
     us-docker.pkg.dev/spanner-omni/images/spanner-omni:2026.r4-lts.1 start-single-server
   ```

2. Save the local Omni profile:

   ```bash
   npx -y symbolspan@0.1.25 setup --backend omni --reconfigure
   ```

   Pass `--endpoint <host:port>` if using a port other than `localhost:15000`.

## Step 4 — Verify live reload

Call `symbolspan_list_repos` now. The Symbolspan MCP server watches `~/.config/symbolspan/config.json` and reloads automatically on the next tool call — **no agent restart is needed**. Report the connected repositories (or note that the database is connected and ready for repos to be indexed).
