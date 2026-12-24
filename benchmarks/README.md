# Test findings

What we measured about Symbolspan, including the results that do not favor it. This page is for anyone deciding whether to use it, and for contributors who want to repeat or beat a result.

| Question | Finding | Details |
|---|---|---|
| Does it save an AI agent tokens or time? | **No.** In two tests the agent used more tokens and took longer with it. | [Below](#does-it-save-an-agent-tokens-or-time) |
| Do shorter lookups fix that? | **Only partly.** They remove most of the extra tokens, not the extra time. They are now the default. | [Below](#do-shorter-lookups-fix-that) |
| Can one YugabyteDB cluster hold many repos? | **Yes, 353 repos** on 3 small nodes, after three problems were fixed. | [Many repos](../docs/yugabytedb-testing.md#many-repos) |
| Does it survive losing a node? | **Yes**, with no lost writes. A frozen node stops work for about 25 seconds. | [Losing a node](../docs/yugabytedb-testing.md#losing-a-node) |
| Does it handle very large repos? | **Yes**, up to the Linux kernel: 28 minutes for the first upload. | [Large repos](../docs/yugabytedb-testing.md#large-repos) |
| Is the shared graph right when uploads crash or overlap? | **Mostly.** A model check found six bugs. Four are fixed and **two are open**. | [Publish protocol](../verify/publish-protocol/VERIFY.md#findings) |

All tests are from December 2026.

## Still open

- **An agent is not cheaper or faster with Symbolspan** in any setup tested so far.
- **An upload that goes silent for over 5 minutes can damage a newer one.** When it wakes, for example after a laptop sleeps, it can overwrite part of the newer graph or its commit stamp. See [Findings 1 and 2](../verify/publish-protocol/VERIFY.md#findings).

What has not been tested is listed under [Limits](#limits) and, for the database, in [What is not tested](../docs/yugabytedb-testing.md#what-is-not-tested).

## Does it save an agent tokens or time?

No. The first test asked 9 questions about Django, VS Code and Kubernetes, all cloned locally, 3 times each with and without Symbolspan (54 runs).

| Average per question | Without | With | Change |
|---|---|---|---|
| Tokens | 63.3k | 76.7k | +21% |
| Time | 21.7 s | 27.3 s | +26% |
| Tool calls | 6.7 | 7.0 | |
| Key facts found | 213 of 213 | 213 of 213 | |

In 27 matched pairs, Symbolspan never used fewer tokens, and it was faster in 3. Each lookup returned about 22 KB, and lookups did not reduce the number of tool calls.

Data and scripts: [`savings-1`](savings-1/), with every question in [`summary.md`](savings-1/summary.md).

## Do shorter lookups fix that?

Only partly. The second test compared three ways: without Symbolspan, release 0.1.20, and a version whose lookups return about a third of the text. It repeated the 9 questions and added 6 about projects that were not cloned: Kafka, Rails and Tokio (135 runs).

| Average per question | Without | 0.1.20 | Shorter lookups |
|---|---|---|---|
| Tokens, cloned | 62.3k | 80.3k | 64.6k |
| Tokens, not cloned | 55.0k | 75.3k | 57.8k |
| Median time, cloned | 18.5 s | 28.9 s | 26.2 s |
| Median time, not cloned | 19.5 s | 37.5 s | 35.5 s |
| Tool calls, cloned | 6.6 | 7.2 | 6.8 |
| Tool calls, not cloned | 5.1 | 7.2 | 6.7 |
| Key facts found | 323 of 327 | 327 of 327 | 324 of 327 |

- **Against 0.1.20,** shorter lookups used fewer tokens in 43 of 45 matched comparisons.
- **Against no Symbolspan,** they used fewer tokens in 15 of 45 and were faster in 5 of 45.
- **Why there is no saving:** lookups add to the agent's work and do not replace it. The extra time is about the time spent waiting for lookups. In at least 13 of 18 runs on projects that were not cloned, the agent downloaded source code as well.
- **Quality:** the differences in key facts are too small to mean anything.

Shorter lookups became the default after 0.1.20. `SPANNERCG_EXPLORE_DETAIL=full` brings the old output back.

The test also found that, outside a project folder, every `explore --repo` call reopened the repo. That took 8 to 17 seconds on Kafka and Kubernetes. It is fixed: a repeated Kafka lookup went from about 10 seconds to 1.

Data and scripts: [`savings-2`](savings-2/), with every question in [`summary.md`](savings-2/summary.md).

## How the agent tests work

- **Agent:** a coding agent on Claude Sonnet (the `sonnet` alias; the tool did not show the exact version), with a new context for each run.
- **Same moment:** the ways of asking one question ran at the same time, six runs at once.
- **Instructions:** the runs with Symbolspan got the text of its own agent skill. `prompt.mjs` prints the exact prompt.
- **Lookups:** they went through `symbolspan explore`, which returns the same text as the MCP tool.
- **Grading:** patterns for key facts, taken from the source by plain search (`questions.json`).
- **Setup:** one YugabyteDB 2025.2.9.1 node on the same 4-core machine as the agents. Source stored, no SCIP files. Test 1 ran on commit b0704e2. Test 2 compared fa7efab, whose lookups are the same as in 0.1.20, with commit e8a7651 for cloned projects and ca23af1 for the others. The data files call the two versions `current` and `short`.

### Limits

- Tokens are the size of the agent's context at the end of a run, not the billed total. About 42k to 45k of it in test 1, and 37k in test 2, is there before the agent starts. The difference in the work itself is therefore larger than the percentages show.
- One model, 3 repeats per question, and only questions about reading code. Editing tasks are untested.
- These are well-known public projects that a model may partly know and an agent can clone in seconds.
- In test 1, the 3 questions without code names were added after seeing early results, because naming code favors plain search.
- In test 2, one test question was looked at while designing the shorter output. For projects that were not cloned, the shorter version also had the `--repo` fix. Three Kafka runs made before that fix were discarded and repeated.
- One run of 0.1.20 in test 2 stalled for 289 seconds for a reason unrelated to its lookup, so that test reports median times.
- Token counts, tool calls and times were copied by hand from what the agent tool reported.

### Repeat it

Each folder holds `questions.json`, `prompt.mjs`, `setup.sh`, all answers (`answers.json`), the raw numbers (`runs.csv`) and every lookup's time and size (`symbolspan-calls.tsv`).

To get the published tables from the saved data:

```bash
node benchmarks/savings-1/analyze.mjs
node benchmarks/savings-2/analyze.mjs
```

To run the agents again:

1. Build Symbolspan and start a database with `scripts/ci/yugabyte-start.sh 2025.2.9.1-b3 1`. For test 2, build fa7efab and ca23af1 in two folders.
2. Run `setup.sh` with `BENCH_ROOT` set to a folder named `bench`. It clones the projects at exact commits and indexes them. It collects commands that were run one by one, and has not been run as a whole.
3. Put `symbolspan-logged.sh` on your `PATH` as `symbolspan`, and set the variables it names.
4. Give each prompt from `prompt.mjs` to a new agent. Record its tokens, tool calls and milliseconds in `runs.csv`, and its answer in `answers.json` under `<question>.<way>.<run>`.
5. Run `analyze.mjs` on the folder with your data.

Expect the same direction, not identical numbers.
