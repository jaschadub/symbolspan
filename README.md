<img src="https://raw.githubusercontent.com/jaschadub/symbolspan/main/assets/logo.png" alt="Symbolspan logo" width="96" height="96" />

# Symbolspan

[![npm version](https://img.shields.io/npm/v/symbolspan?logo=npm)](https://www.npmjs.com/package/symbolspan)
[![npm downloads](https://img.shields.io/npm/dm/symbolspan)](https://www.npmjs.com/package/symbolspan)
[![Documentation](https://img.shields.io/badge/docs-read-blue?logo=readthedocs&logoColor=white)](https://github.com/jaschadub/symbolspan/blob/main/docs/README.md)
[![Build](https://img.shields.io/github/actions/workflow/status/jaschadub/symbolspan/ci.yml?branch=main&label=build&logo=github)](https://github.com/jaschadub/symbolspan/actions/workflows/ci.yml?query=branch%3Amain)
[![YugabyteDB tests](https://img.shields.io/github/actions/workflow/status/jaschadub/symbolspan/yugabyte.yml?branch=main&label=YugabyteDB%20tests)](https://github.com/jaschadub/symbolspan/actions/workflows/yugabyte.yml?query=branch%3Amain)
[![PostgreSQL tests](https://img.shields.io/github/actions/workflow/status/jaschadub/symbolspan/postgres.yml?branch=main&label=PostgreSQL%20tests)](https://github.com/jaschadub/symbolspan/actions/workflows/postgres.yml?query=branch%3Amain)
[![Formal proofs](https://img.shields.io/github/actions/workflow/status/jaschadub/symbolspan/formal-proofs.yml?branch=main&label=formal%20proofs)](https://github.com/jaschadub/symbolspan/actions/workflows/formal-proofs.yml?query=branch%3Amain)
[![Node.js version](https://img.shields.io/node/v/symbolspan?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![MIT license](https://img.shields.io/npm/l/symbolspan)](https://github.com/jaschadub/symbolspan/blob/main/LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/jaschadub/symbolspan?style=social)](https://github.com/jaschadub/symbolspan/stargazers)

**Let your agents understand all your repos, even the ones they can't open.**

Symbolspan is a shared code graph for AI coding agents. It runs on a YugabyteDB or PostgreSQL server you control, with no cloud account needed. Index each repo once, and every engineer's agent can ask about all of them over MCP.

<img src="https://raw.githubusercontent.com/jaschadub/symbolspan/main/assets/demo-find-every-use.gif" alt="Terminal: from an empty folder, symbolspan uses http-errors finds every use across 10 repos" width="900" />

*From an empty folder: every use of one library across ten repos, in one command.*

| Measured on 42 related repos | Without | With Symbolspan |
|---|---|---|
| Key facts found when the agent can't open the other repos | 36% | **99%** |
| Median time to find every use across all repos, when the agent may clone them | 64 s | **38 s** |

These are small tests on YugabyteDB. For code the agent already has, Symbolspan used more tokens and took longer. [All results, including the bad ones](benchmarks/README.md).

## Try it on one machine

You need Docker and Node.js 22.16 or later. This starts a one-node YugabyteDB on your machine and publishes a repo to it:

```bash
npm i -g symbolspan

docker run -d --name symbolspan-yugabyte --hostname yugabyte -p 127.0.0.1:5433:5433 -v symbolspan-yugabyte:/root/var \
  yugabytedb/yugabyte:2025.2.9.1-b3 bin/yugabyted start --background=false --callhome=false \
  --tserver_flags=yb_enable_read_committed_isolation=true
until docker exec symbolspan-yugabyte bin/ysqlsh -h yugabyte -c 'SELECT 1' >/dev/null 2>&1; do sleep 2; done

symbolspan setup --backend yugabyte

cd your-project
symbolspan index --store-source
symbolspan install
```

Restart your agent and ask "How does a payment request reach the database?", or anything else about the repo. The [YugabyteDB guide](docs/yugabytedb.md) explains each step, how to remove the trial, and how to run a cluster for your team.

No Node.js? [Use Docker Compose](docs/docker.md#try-it-with-docker-compose). Already have a PostgreSQL server? Use [that instead](docs/postgresql.md).

## What you can do with it

- **Ask how something works.** Your agent gets the relevant source, the call paths and what depends on them. Lookups are short: long functions are cut to the lines that matter, with every cut marked.
- **Ask in your own words.** "Where are retries handled?" finds `RetryMiddleware`, without knowing its name. In [our test](benchmarks/right-file-first/summary.md) with 1,013 such questions, the first file shown was a right one for 76%, up from 47% before 0.1.25 (0.1.25 itself: 67%). Harder questions do worse. [How it searches](using-symbolspan.md#ask-in-your-own-words).
- **Find every use of something across all your repos, in one call.** Give a class, function, package, event name or URL path, and get each use by repo, file and line, including code that uses another repo's library. Agents do this by themselves, or run `symbolspan uses <names...>`.
- **Ask about repos you never cloned.** Every question can name another repo on the shared database.
- **Keep source code away from the model.** Turn on [private mode](#keep-source-code-private) for a repo, and lookups give its structure but no function bodies or values.
- **Browse code without an agent.** The [dashboard](using-symbolspan.md#search-code-in-the-dashboard) has code search and call graphs.
- **Publish from several machines.** Uploads survive restarts and lost connections, and one that stalls, such as on a laptop that sleeps, cannot damage a newer graph.

The dashboard's **Graph** tab shows who calls a function, and what calls those callers:

<img src="https://raw.githubusercontent.com/jaschadub/symbolspan/main/assets/dashboard-code-search.png" alt="Symbolspan dashboard showing the call graph of a function in Prometheus" width="900" />

Its first page lists every repo on the shared instance:

<img src="https://raw.githubusercontent.com/jaschadub/symbolspan/main/assets/dashboard-repo-details.png" alt="Symbolspan dashboard showing every repo on the shared instance, with one repo's details expanded" width="900" />

Before you choose it to save tokens or time, read [what we measured](benchmarks/README.md): it helps with code your agent cannot fetch and with finding every use across many repos, and in the other tests agents were slower with it.

## Table of contents

- [Try it on one machine](#try-it-on-one-machine)
- [What you can do with it](#what-you-can-do-with-it)
- [Get started](#get-started)
- [Keep source code private](#keep-source-code-private)
- [The two roles](#the-two-roles)
- [Documentation](#documentation)
- [Relation to SpannerCG](#relation-to-spannercg)
- [Language support](#language-support)
- [License](#license)

## Get started

Symbolspan runs on Node.js 22.16 or later.

### Your team already runs Symbolspan

Install the plugin in your agent, then ask the agent to **"Set up Symbolspan"**. It asks which database your team uses and connects this machine.

| Agent | Install |
|---|---|
| Antigravity | `agy plugin install https://github.com/jaschadub/symbolspan/plugin` |
| Claude Code | `claude plugin marketplace add jaschadub/symbolspan`, then `claude plugin install symbolspan@symbolspan` |
| Codex | `codex plugin marketplace add jaschadub/symbolspan`, then `codex plugin add symbolspan@symbolspan` |
| Cursor (now Grok Build) | `grok plugin install jaschadub/symbolspan#plugin`, or [in the desktop app](using-symbolspan.md#install-as-an-agent-plugin-recommended) |
| Pi | `pi install npm:symbolspan` |

For sandboxed agents, tool permissions, automatic setup for a whole team and other agents, see [Configure your agents](using-symbolspan.md#configure-your-agents).

<a id="you-are-trying-it-out-or-setting-it-up-for-a-team"></a>

### You are setting it up for a team

1. Choose a database, and follow its guide to start it and connect:

   | Database | Choose it when | Set up |
   |---|---|---|
   | **YugabyteDB** | You want to run it yourself, on any cloud or your own machines, with no Google Cloud account. | [Quick start](docs/yugabytedb.md) |
   | **PostgreSQL** | You already run a PostgreSQL server, or want the simplest one to run. | [Quick start](docs/postgresql.md) |
   | **Google Cloud Spanner** | Your team is on Google Cloud and wants a managed service. | [Quick start](docs/google-cloud-spanner.md) |
   | **Spanner Omni** | You want Spanner on one machine, for trying it out or working locally. | [Run locally](docs/spanner-omni.md) |

   The commands and agent tools are the same on all four.

2. Publish each repo. `census` suggests files to leave out, and `--store-source` lets agents read code from repos they haven't cloned, and finds the right file more often:

   ```bash
   cd your-project
   symbolspan census
   symbolspan index --store-source
   ```

3. Commit `symbolspan.json`, so that your teammates' agents find this repo's graph. After changes merge, run `symbolspan sync --store-source`.

Each database guide has the full walkthrough and the setup for a team. For CI, monitoring and removal, see [Manage repos on the shared instance](repo-management.md).

## Keep source code private

If source code must not reach the model, turn on private mode for the repo. It needs version 0.1.23 or later. Add the setting to the repo's `symbolspan.json`:

```json
{ "repoId": "acme/payments-service", "privateMode": true }
```

Then publish, and commit the file:

```bash
symbolspan index   # the first time
symbolspan sync    # for a repo that is already published
```

Lookups then return no function bodies, constant values or default values, and the shared database doesn't hold them. Names, types, file paths, links and comments still reach the model; `"no-comments"` instead of `true` leaves out the comments too.

It covers Symbolspan's answers only: an agent that can open the files can still read them. [Private mode](docs/private-mode.md) explains how to prevent that, and the other limits.

## The two roles

Symbolspan serves one shared code graph to a whole team. Which commands you run depends on which side of that graph you're on:

| | Platform team: runs the graph | Individual engineer: uses the graph |
|---|---|---|
| **Goal** | Onboard repos and keep their graphs fresh on the shared instance. | Get accurate answers in your agent about any onboarded repo. |
| **One-time setup** | `symbolspan setup` prepares the shared database. | Install the Symbolspan plugin (or the CLI) and connect to your team's database. |
| **Per repo** | `census`, then `index` to publish; `sync` to keep fresh. | Nothing. Open the repo; your agent attaches automatically. |
| **Indexing** | Yes, with a SCIP artifact for compiler-verified references. | Never. Reads the published graph. |
| **What's committed** | A small `symbolspan.json`: the repo ID and exclude patterns, never where the database is. | Nothing. You clone what the platform team set up. |
| **Main commands** | `setup`, `census`, `index`, `sync`, `repos`, `status --dashboard`, `drop-repo` | `setup` (YugabyteDB, PostgreSQL) or `connect` (Google Cloud Spanner), then `repos` to browse and `uses` to search every repo. Your agent does the rest. |

## Documentation

<!-- Sections that moved to docs/: old links to them land here. -->
<a id="install-as-an-agent-plugin-recommended-for-engineers"></a><a id="install-the-cli-platform-team-and-other-coding-agents"></a><a id="quick-start-with-yugabytedb"></a><a id="run-yugabytedb-for-your-team"></a><a id="quick-start-with-google-cloud-spanner"></a><a id="connect-as-an-individual-engineer"></a><a id="onboard-repos-as-the-platform-team"></a><a id="quick-start-with-postgresql"></a><a id="run-postgresql-for-your-team"></a><a id="run-locally-with-spanner-omni-instead-of-cloud-spanner"></a><a id="configure-your-agents"></a>

**Set up**

- [Install the CLI](docs/install.md)
- [Docker](docs/docker.md): the image for CI jobs, and a Compose file for trying it without Node.js.
- [YugabyteDB](docs/yugabytedb.md): quick start, team setup, CI, sizing and large repos.
- [PostgreSQL](docs/postgresql.md): quick start, team setup, CI, connection limits and large repos.
- [Google Cloud Spanner](docs/google-cloud-spanner.md): connecting as an engineer, and onboarding repos as the platform team.
- [Spanner Omni](docs/spanner-omni.md): everything on one machine.
- [Terraform](terraform/README.md): the shared Spanner instance, access, keyless CI and a scheduled sync job on Google Cloud.

**Use and operate**

- [Use Symbolspan with your AI agent](using-symbolspan.md): agent configuration, asking in your own words, questions across repos, finding every use of a name, code search in the dashboard, and troubleshooting.
- [Agent guide](agent-guide.md): one page to hand to an AI agent, with setup, the tools and when to use them.
- [Private mode](docs/private-mode.md): keep source code away from the model.
- [Manage repos on the shared instance](repo-management.md): onboarding many repos, syncing from CI, upgrading, dropping and re-adding a repo, the live dashboard, and troubleshooting.
- [SCIP build recipes](docs/examples/scip-build-recipes/README.md): compiler-exact references, built in CI for each language.

**Evaluate**

- [Test findings](benchmarks/README.md): what we measured, including that Symbolspan did not save an AI agent tokens or time but did let it answer questions about code it could not fetch, with the data to repeat it.
- [How the YugabyteDB and PostgreSQL backends are tested](docs/yugabytedb-testing.md): test suites, failure and scale results, and known gaps.

## Relation to SpannerCG

Symbolspan is Google's [SpannerCG](https://github.com/cloudspannerecosystem/spannercg) with a choice of database. Spanner support follows upstream. Commands, settings, files and agent tools are named after Symbolspan. The [names from before the rename](using-symbolspan.md#names-from-before-the-rename) keep working, so existing setups do too.

Symbolspan is an independent project and isn't affiliated with Google.

## Language support

Every supported language gets the same treatment: full structural extraction and cross-file resolution into one graph, with no per-language setup.

TypeScript · JavaScript · ArkTS · Python · Go · Rust · Java · C# · VB.NET · PHP · Ruby · C · C++ · CUDA · Objective-C · Metal · Swift · Kotlin · Scala · Dart · Lua · Luau · R · Nix · Erlang · CFML · COBOL · Solidity · Terraform/OpenTofu · Svelte · Vue · Astro · Liquid · Pascal/Delphi

Compiler-verified accuracy through `--scip` is available for TypeScript/JavaScript, Python, Java, Kotlin, C#, Go, Rust, Ruby, and C/C++. Every other language indexes with best-effort reference resolution.

Multi-language repos index into one graph across all their languages. Pass a separate SCIP artifact per language, such as `symbolspan index --scip scip-java.scip --scip scip-python.scip`, so each language gets compiler-verified accuracy.

## License

Licensed under the [MIT License](LICENSE).

Symbolspan is based on and derived from [SpannerCG](https://github.com/cloudspannerecosystem/spannercg) by Google LLC, which is based on and derived from [CodeGraph](https://github.com/colbymchenry/codegraph) by Colby Mchenry, originally released under the MIT License. All copyright notices are preserved in [LICENSE](LICENSE).
