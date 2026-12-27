# Symbolspan Plugin

**One shared code graph for your whole team, served from YugabyteDB, Google Spanner or PostgreSQL.**

This plugin connects your AI coding agent (Antigravity, Claude Code, Codex, Cursor/Grok Build, Pi, or any [Agent Plugins](https://agent-plugins.org)–compatible client) to Symbolspan over MCP. Ask how a feature works, trace call paths across functions and dynamic dispatch, or check blast radius before editing — in one call, for repositories you cloned and repositories you never checked out.

Symbolspan is built on [SpannerCG](https://github.com/cloudspannerecosystem/spannercg). Up to version 0.1.25 its tools were called `spannercg_explore`, `spannercg_uses` and `spannercg_list_repos`.

## What it can do

- Answer how a feature works, with the source, the call paths and what depends on it.
- Find every use of a class, function, package, event name or URL path across all indexed repositories, in one call.
- Do both for repositories you never cloned.
- Keep source code away from the model, for repositories published in [private mode](https://github.com/jaschadub/symbolspan/blob/main/docs/private-mode.md).

## What's included

- **MCP server (`symbolspan`):** launches `symbolspan` (`serve --mcp`) via `npx`, exposing `symbolspan_explore`, `symbolspan_uses` and `symbolspan_list_repos`.
- **Skills:**
  - `symbolspan` — teaches the agent and subagents when to query the code graph vs. built-in tools.
  - `symbolspan-setup` — walks you through one-time connection setup to your team's database.
- **Rules / context:** lightweight, conditional guidance (`rules/AGENTS.md` for Antigravity, `SYMBOLSPAN.md` for Gemini CLI) that stays quiet in non-onboarded repositories.

## Prerequisites

- **Node.js** `22.16+` (or `24+`).
- Access to your team's database, one of:
  - **YugabyteDB or PostgreSQL:** the server's endpoint and a user that can read the graph databases. PostgreSQL 14 or YugabyteDB 2025.2, or later. Passwords go in `~/.pgpass`, never in the endpoint.
  - **Google Spanner:** `gcloud auth application-default login`, and `roles/spanner.databaseReader` on the instance.

## Installation

- **Antigravity:**

  ```bash
  agy plugin install https://github.com/jaschadub/symbolspan/plugin
  ```

- **Claude Code:**

  ```bash
  claude plugin marketplace add jaschadub/symbolspan
  claude plugin install symbolspan@symbolspan
  ```

  To avoid first-use approval prompts, allow the plugin's MCP tools (`mcp__plugin_symbolspan_symbolspan__*`) in your settings.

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

## One-time setup

After installing, ask your agent to **"Set up Symbolspan"** (or invoke `/symbolspan-setup` in Antigravity, `/symbolspan:symbolspan-setup` in Claude Code, or `/skill:symbolspan-setup` in Pi). It asks which database your team uses and connects this machine. In sandboxed environments like Codex, run one of these once in your own terminal instead:

```bash
npx -y symbolspan@0.1.25 setup --backend yugabyte --endpoint '<ENDPOINT>'    # YugabyteDB
npx -y symbolspan@0.1.25 setup --backend postgres --endpoint '<ENDPOINT>'    # PostgreSQL
npx -y symbolspan@0.1.25 connect                                             # Google Spanner
```

The MCP server picks up the saved connection by itself; no restart is needed.

## Example prompts

- *"How does a payment request reach the database?"*
- *"What depends on `OrderService.reserve`, and what breaks if I change it?"*
- *"Which repositories are indexed on our Symbolspan instance?"*
- *"Which of our repositories use `ReservationService`?"*
- *"In `acme/inventory`, how does a stock reservation get released when an order is cancelled?"*

## Documentation & License

- Full documentation: [jaschadub/symbolspan](https://github.com/jaschadub/symbolspan)
- Licensed under the [MIT License](LICENSE).
