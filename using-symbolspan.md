# Use Symbolspan with your AI agent

This guide is for engineers who use the shared graph through an AI coding agent. It covers agent configuration, asking questions within and across repos, searching code in the dashboard, and verifying that everything works.

You never index anything. You read graphs that the platform team already published.

## Table of contents

- [Prerequisites](#prerequisites)
- [How your agent uses Symbolspan](#how-your-agent-uses-symbolspan)
- [Configure your agents](#configure-your-agents)
- [Ask questions about a repo](#ask-questions-about-a-repo)
- [Ask questions across repos](#ask-questions-across-repos)
- [Keep source code away from the model](#keep-source-code-away-from-the-model)
- [Search code in the dashboard](#search-code-in-the-dashboard)
- [Verify your setup](#verify-your-setup)
- [Troubleshoot](#troubleshoot)
- [Reference](#reference)

## Prerequisites

- Your platform team has onboarded repos to a shared YugabyteDB cluster, Google Cloud Spanner instance or PostgreSQL server (or you have indexed repos into a local database on this machine). To check, run `symbolspan repos`.
- You configured this machine once with `symbolspan setup --backend yugabyte` (for a [YugabyteDB cluster](docs/yugabytedb.md#quick-start-with-yugabytedb)), `symbolspan connect` (for a team Cloud Spanner instance), `symbolspan setup --backend postgres` (for a [PostgreSQL server](docs/postgresql.md#quick-start-with-postgresql)), or `symbolspan setup --backend omni` (for a local Spanner Omni container on `localhost:15000`). The [quick start](README.md#get-started) covers all four.
- You use an agent that supports MCP, such as Claude Code, Cursor, Codex CLI, opencode, Hermes Agent, Gemini CLI, Antigravity, or Kiro.

## How your agent uses Symbolspan

Your agent gets three tools:

| Tool | What it does |
|---|---|
| `symbolspan_explore` | Takes a question or a few symbol names, and returns the most relevant source code, the call paths between the symbols, and what depends on them. Long functions are cut to the relevant lines, with every cut marked. |
| `symbolspan_uses` | Finds every use of up to 10 names or texts across all repos on the instance, in one call. |
| `symbolspan_list_repos` | Lists every repo on the instance. |

You don't call these tools yourself. The agent picks them up automatically after you configure it.

## Configure your agents

Install the **Symbolspan plugin** (recommended for Antigravity, Claude Code, Codex, Cursor/Grok Build and Pi), or use the **CLI installer** (`symbolspan install`) for other coding agents. Both work with every supported database.

### Install as an agent plugin (recommended)

The plugin bundles the MCP server and two skills (`symbolspan` and `symbolspan-setup`), plus short agent rules for Antigravity. The tools are `symbolspan_explore`, `symbolspan_uses` and `symbolspan_list_repos` (up to version 0.1.25: `spannercg_explore` and so on).

- **Antigravity:**

  ```bash
  agy plugin install https://github.com/jaschadub/symbolspan/plugin
  ```

- **Claude Code:**

  ```bash
  claude plugin marketplace add jaschadub/symbolspan
  claude plugin install symbolspan@symbolspan
  ```

  To avoid first-use approval prompts, add `"mcp__plugin_symbolspan_symbolspan__*"` to `permissions.allow` in `~/.claude/settings.json` (or `.claude/settings.json`).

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

  This needs a Pi version with built-in MCP support.

After installing, ask your agent to **"Set up Symbolspan"** (or invoke `/symbolspan-setup` in Antigravity, `/symbolspan:symbolspan-setup` in Claude Code, or `/skill:symbolspan-setup` in Pi). It asks which database your team uses and connects this machine. In sandboxed environments like Codex, run one of these once in your own terminal instead:

```bash
npx -y symbolspan setup --backend yugabyte --endpoint '<ENDPOINT>'    # YugabyteDB
npx -y symbolspan setup --backend postgres --endpoint '<ENDPOINT>'    # PostgreSQL
npx -y symbolspan connect                                             # Google Spanner
```

The MCP server picks up the saved connection by itself; no restart is needed.

> **Avoid duplicate servers:** if you configured an agent with `symbolspan install`, or installed upstream's SpannerCG plugin, remove that first (`symbolspan uninstall`, or your agent's plugin manager), or the agent may launch two servers.

#### Roll out automatically across a team repo (Claude Code)

Platform teams that commit `symbolspan.json` can also commit a `.claude/settings.json` snippet so every engineer who opens and trusts the repository gets the plugin wired up automatically:

```json
{
  "extraKnownMarketplaces": {
    "symbolspan": {
      "source": {
        "source": "github",
        "repo": "jaschadub/symbolspan"
      }
    }
  },
  "enabledPlugins": {
    "symbolspan@symbolspan": true
  }
}
```

### Install via the CLI (other coding agents)

On Google Cloud Spanner, `symbolspan connect` offers to configure your agents at the end. If you accepted, skip to [Verify your setup](#verify-your-setup).

1. Run the installer:

   ```bash
   symbolspan install
   ```

   The installer lists the agents it detected, with the installed ones preselected.

2. Choose the location when prompted:

   - `global`: every project on this machine. This is the usual choice.
   - `local`: the current repo only.

3. Restart your agent session.

**Note:** Agents read MCP configuration at session start. A session that was already open doesn't see the new server until you restart it.

For scripted installs, use flags instead of prompts: `--target claude,cursor` names specific agents, `--target auto` takes every detected one, and `--yes` runs a non-interactive global install.

### Configure an agent that isn't detected

Any MCP-capable agent can use Symbolspan. The server is the command `symbolspan serve --mcp` over stdio.

To see a ready-to-paste configuration, print one for a known agent:

```bash
symbolspan install --print-config claude
```

The output is similar to the following:

```
# Add to ~/.claude.json

{
  "mcpServers": {
    "symbolspan": {
      "type": "stdio",
      "command": "symbolspan",
      "args": ["serve", "--mcp"]
    }
  }
}
```

Adapt this block to your agent's MCP configuration format, then restart the agent. For a TOML example, run `symbolspan install --print-config codex`.

### Uninstall

To remove the server from every configured agent, run the following command:

```bash
symbolspan uninstall
```

Project graphs and your machine configuration are left untouched. To remove the CLI itself, run `npm uninstall -g symbolspan`.

## Ask questions about a repo

Open an onboarded repo in your agent and ask about the code. Symbolspan is strongest on questions about structure and flow, where the answer is a path through the code:

> "How does a payment request reach the database?"

> "What happens between clicking Save and the confirmation toast appearing?"

> "What breaks if I change the signature of `ReservationService.release`?"

> "Where is retry handled for outbound webhooks?"

A good answer quotes the relevant functions, spells out the call chain between them, and lists what depends on them.

**Note:** The graph reflects the last commit the platform team indexed, not your working tree. Your uncommitted changes are not in it. To see how fresh a repo's graph is, run `symbolspan repos`.

**Note:** In a repo that isn't onboarded, nothing breaks. The agent falls back to its built-in file tools.

### Ask from the terminal

The same engine works without an agent:

```bash
symbolspan explore "how does a stock reservation get released"
```

The command prints the relevant symbols' source, grouped by file, with the call path first. Related commands: `symbolspan query` finds symbols by name or by a question in quotes, and `symbolspan node SYMBOL` prints one symbol's source with its callers and callees.

### Ask in your own words

You don't need to know what something is called. Search matches other forms of a word and the words inside names:

```bash
symbolspan query "where are retries handled"
```

In the Scrapy project, the output starts like this:

```
file        retry.py
  downloadermiddlewares/retry.py:1

class       RetryMiddleware
  downloadermiddlewares/retry.py:146
```

`explore`, the agent tools and `--repo` search the same way. It works in two steps:

1. Names, signatures, comments and file paths pick up to 100 likely files.
2. The text of those files, function bodies included, decides their order. It is read for that one question and not added to an index. This step needs a version newer than 0.1.25.

The second step needs the source: a checkout on your machine, or a repo published with `--store-source`. In [private mode](docs/private-mode.md) it is always skipped.

To get better answers:

- **Use words the code might use.** "Where are retries handled" works better than "what happens when it goes wrong". If no word of your question is in the names, comments or code, search can miss the file.
- **Name the folder if you know it**, as in "what adds a job to the queue in `pkg/controller/deployment`". Files there come first.
- **Say "tests" if you want tests.** Otherwise they rank lower.
- **Use the exact name if you have it.** `symbolspan explore RetryMiddleware` leads with its definition.

The first file shown is a right one for 76% of the questions in [our test](benchmarks/right-file-first/summary.md), and for 23% of a harder set that avoids the words used in the code. So if the first answer looks wrong, look at the next files or ask again in other words.

The first question on a repo builds a small index, which takes up to 4 seconds on very large repos. For a repo on your machine it is kept in `.symbolspan/question-index.db`, which you can delete at any time. For the settings that change the ranking, see [`SYMBOLSPAN_PLAIN_LANGUAGE` and `SYMBOLSPAN_SEARCH_MODEL`](#reference).

## Ask questions across repos

Every repo on the instance is queryable from anywhere, including repos you never cloned.

1. List the available repos:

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

2. Name the repo in your question. The agent routes the question to that repo's graph:

   > "In `inventory`, how does a stock reservation get released when an order is cancelled?"

   > "How does `checkout-web` call the payments service? Which endpoints does it hit?"

   You can ask from any directory. For example, you can work in `checkout-web` and ask about `payments-service` without checking it out. The agent can also discover the repo list itself, so questions like "Which of our indexed repos define a Kafka consumer?" work too. For "who uses this?", the agent searches all repos in one call.

3. To do the same from the terminal, pass `--repo`:

   ```bash
   symbolspan explore ReservationService release --repo inventory
   symbolspan status --repo inventory
   ```

   Every read command accepts `--repo`: `query`, `node`, `callers`, `callees`, `impact`, `files`, and `affected` all answer from any repo on the instance the same way.

4. To find every use of a class, function, package, event name or URL path in all repos at once:

   ```bash
   symbolspan uses ReservationService "reservation.released"
   ```

   The output is similar to the following:

   ```
   "ReservationService" is in 3 files of 2 repos (3 searched).

   acme/inventory (defines it): 2 files
     src/reservations/service.ts
       12: export class ReservationService {
     src/api/routes.ts
       31 in registerRoutes: const service = new ReservationService(db);
     left out: 4 test or example files

   acme/checkout-web: 1 file
     src/cart/reserve.ts
       3: import { ReservationService } from '@acme/inventory';
   ```

   Each use comes with its file, line, enclosing function and code, and repos that could not be searched are named. For YAML and `.properties` files it gives only the place, because their values may be secrets. Text is matched exactly, as whole words. Test and example files are only counted unless you pass `--tests`. To search one repo only, pass `--repo`. Repos indexed without `--store-source` are searched by imports, definitions and calls only. No reindex is needed.

**Note:** Repo names match leniently. Any unambiguous fragment works, and an unknown name returns the list of repos that exist.

## Keep source code away from the model

If a repo's source must not reach the model, turn on private mode: add `"privateMode": true` to its `symbolspan.json` and run `symbolspan sync`. Agents then get names, types, locations and links, but no function bodies or values. See [Private mode](docs/private-mode.md) for what still reaches the model, and how to stop the agent from opening the files itself.

## Search code in the dashboard

To browse a codebase yourself, without phrasing anything as a question, start the dashboard:

```bash
symbolspan status --dashboard
```

Open the printed URL, `http://127.0.0.1:7317/`, and pick a repo.

![Code search in the Symbolspan dashboard, showing the call-chain graph for a searched symbol](assets/dashboard-code-search.png)

- Type a symbol name in the search box, or press `/` to jump to it. Autocomplete suggests symbols as you type, and results show source snippets from the graph.
- Click a result to open the full file at the match.
- Open the **Graph** tab to see the symbol's call chain as a diagram, with arrows from caller to callee. Click **+** on a caller to expand one more level of callers, and click any node to open its file.

The dashboard reads the same graphs your agent reads, so it's also a direct way to see what the agent sees. It's only reachable from your own machine.

## Verify your setup

Run these checks in order. Each one isolates a different part of the chain.

1. Confirm that this machine can reach the instance:

   ```bash
   symbolspan repos
   ```

   A repo list means your credentials and network are fine. An error here is a connection problem; see [Troubleshoot](#troubleshoot).

2. Confirm that the graph answers:

   ```bash
   symbolspan explore "how does checkout work"
   ```

   Source blocks in the output mean the graph side works end to end. Any remaining problem is agent wiring.

3. Confirm that the agent uses it. Ask a flow question in your agent and watch the tool calls for `symbolspan_explore`. In Claude Code, the `/mcp` command also lists the server as connected.

## Troubleshoot

### The agent never calls `symbolspan_explore`

In order of likelihood:

1. The session is older than the install. Restart the agent.
2. The agent needs a nudge. Say "use symbolspan" once; it sticks for the session.
3. The agent isn't configured. Run `symbolspan install` and check that the agent is listed as configured.

### Tool calls fail with a credentials error

On YugabyteDB or PostgreSQL, see [the login section](#could-not-reach-yugabytedb-or-yugabytedb-rejected-the-login) below. On Google Cloud Spanner, your Google Cloud sign-in expired. Sign in again:

```bash
gcloud auth application-default login
```

### `Your account can't read … on instance …`

You're missing the reader role. Ask your platform team for `roles/spanner.databaseReader` on the instance. On YugabyteDB or PostgreSQL, the user needs [`pg_read_all_data`](docs/postgresql.md#run-postgresql-for-your-team).

### The agent reads files one by one in a repo that should be indexed

Run `symbolspan repos` and check that the repo is listed. If it's missing, ask your platform team to onboard it. If it's listed, check that your checkout carries the repo's identity: a committed `repoId` in `symbolspan.json`, or a git origin that matches the indexed name. The database address comes from your machine's `symbolspan setup` or `symbolspan connect` settings, never from the repo.

### A question in plain words finds the wrong files

- Ask again with words the code might use, or name the folder. See [Ask in your own words](#ask-in-your-own-words).
- For a repo you haven't cloned, check that it was published with `--store-source`. Without the source, search sees only names, signatures and comments. In private mode that is on purpose.
- Check that `SYMBOLSPAN_NO_SEARCH_SHIM` isn't set. It turns this ranking off for shared repos.

### Answers describe code that has changed

The graph is as fresh as its last build. Check the indexed commit with `symbolspan repos`, and ask your platform team to sync the repo. Most teams sync automatically on merge.

### The dashboard can't reach the remote codebase knowledge

Same causes as the first two checks in [Verify your setup](#verify-your-setup): expired credentials, network or VPN, or a missing reader role (or for local Spanner Omni, a stopped `spannercg-omni` Docker container).

### `Could not connect to local Spanner Omni (omni @ localhost:15000) (ECONNREFUSED)`

If this machine is configured for local Spanner Omni (`backend: 'omni'`), verify that the local container is running (`docker ps`) or start it with `docker start spannercg-omni` (see [Run locally with Spanner Omni instead of Cloud Spanner](docs/spanner-omni.md)). If `Database "…" is missing on local Spanner Omni` appears after a container recreation, the previous container was started without `-v spannercg-omni:/spanner`; re-run `symbolspan setup --backend omni` and `symbolspan index`.

### `Could not reach YugabyteDB` or `YugabyteDB rejected the login`

The same messages exist for PostgreSQL. Check that the server is running and that this machine can reach its port. For a rejected login, put the password in `~/.pgpass`, or set the variable where your agent starts. A variable set in one terminal doesn't reach an agent started elsewhere.

| Database | Default port | Password variable | Setup |
|---|---|---|---|
| YugabyteDB | 5433 (YSQL) | `SYMBOLSPAN_YUGABYTE_PASSWORD` | [Run YugabyteDB for your team](docs/yugabytedb.md#run-yugabytedb-for-your-team) |
| PostgreSQL | 5432 | `SYMBOLSPAN_POSTGRES_PASSWORD` | [Run PostgreSQL for your team](docs/postgresql.md#run-postgresql-for-your-team) |

### `YugabyteDB … has no free connections`

Every node has reached its connection limit (300 by default), and none came free within 30 seconds. If it happens while little is running, the nodes were probably started without `--callhome=false`; see [Run YugabyteDB for your team](docs/yugabytedb.md#run-yugabytedb-for-your-team). On PostgreSQL the limit is 100 by default, for the whole server; see [Run PostgreSQL for your team](docs/postgresql.md#run-postgresql-for-your-team).

### Background helper processes accumulate

Symbolspan keeps a small helper process per project so answers are fast. Helpers exit on their own when idle. To list or stop them, run:

```bash
symbolspan daemon
```

## Reference

| Option | Commands | Purpose |
|---|---|---|
| `--target IDS`, `--location WHERE`, `--yes` | `install`, `uninstall` | Choose agents, choose global or per-repo scope, skip prompts. |
| `--print-config ID` | `install` | Print an agent's configuration block without writing files. |
| `--no-permissions` | `install` | Skip the auto-allow permission list (Claude Code only). |
| `--repo NAME` | `explore`, `uses`, `status`, `query`, `node`, `callers`, `callees`, `impact`, `files`, `affected` | Query another repo on the instance, no checkout needed. |
| `--tests` | `uses` | List uses in test and example files too, instead of only counting them. |
| `--json` | `repos`, `status`, `query` | Machine-readable output. |
| `SYMBOLSPAN_EXPLORE_DETAIL` | environment | Set to `full` for longer lookups with more of the surrounding code. In [our tests](benchmarks/README.md#do-shorter-lookups-fix-that), agents used 24% to 30% more tokens with it. |
| `SYMBOLSPAN_PLAIN_LANGUAGE` | environment | Set to `0` to rank [questions in plain words](#ask-in-your-own-words) as versions before 0.1.25 did. |
| `SYMBOLSPAN_SEARCH_MODEL` | environment | Experimental: a folder with `model_int8.onnx` and `tokenizer.json` of [LateOn-Code-edge](https://huggingface.co/lightonai/LateOn-Code-edge), a 17 MB search model that also finds code that uses other words. It needs `npm install -g onnxruntime-node` (about 300 MB), runs on the CPU and sends nothing anywhere. The gain is [small](benchmarks/right-file-first/summary.md), and each question takes about 0.4 s longer. It is not used in private mode. Version 0.1.25 takes another model, named in its own guide. |
| `SYMBOLSPAN_MCP_TOOLS` | environment | Expose more MCP tools to agents, such as `explore,node,search,callers`. The default is `explore`, plus `uses` and `list_repos` on a machine connected to a shared database. Setting this replaces the default, so name every tool you want. |
| `SYMBOLSPAN_NO_SEARCH_SHIM` | environment | Set to `1` to search in the database instead of downloading all symbols first. Faster to start on very large repos, but [questions in plain words](#ask-in-your-own-words) then find the right file less often. |

A lookup that could not be done, for example because the database is down, prints the reason to stderr and exits with 1. A lookup that finds nothing exits with 0. When `uses` can search only some of the repos, it names the others and exits with 0.

### Names from before the rename

Up to version 0.1.25, settings, files and tools still carried the name of SpannerCG, the project Symbolspan is built on. Newer versions use these names:

| Up to 0.1.25 | Now | What happens to the old one |
|---|---|---|
| `SPANNERCG_…` environment variables | `SYMBOLSPAN_…` | Still read. If both are set, the new name wins. |
| `spannercg_explore` and the other agent tools | `symbolspan_explore` | Calls by the old name still work. |
| `spannercg` server in agent settings | `symbolspan` | `symbolspan install` replaces it, and moves your permission rules for it. |
| `spannercg.json` | `symbolspan.json` | An existing file stays in use. |
| `.spannercg/` in a repo | `.symbolspan/` | An existing folder stays in use, so nothing is indexed again. |
| `~/.config/spannercg/`, `~/.spannercg/` | `~/.config/symbolspan/`, `~/.symbolspan/` | An existing folder stays in use. |
| `spannercg` command | `symbolspan` | Still works. |

Versions up to 0.1.25 know only the old names and ignore the new ones without a message. While some machines or CI jobs still run such a version, keep the old names there, and keep `spannercg.json` in the repo. To switch a repo or a machine later, rename the file or folder. If both exist, only the new one is used.

### Where settings are kept

Your connection settings live in `~/.config/symbolspan/config.json` (`%APPDATA%\symbolspan` on Windows). The file holds the address only, never credentials: those stay with gcloud, or for YugabyteDB and PostgreSQL in `~/.pgpass` or your environment.

## What's next

- For the platform-team side, see [Manage repos on the shared instance](repo-management.md).
- To get started from zero, see the [quick start](README.md#get-started).
