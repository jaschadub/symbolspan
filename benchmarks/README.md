# Test findings

What we measured about Symbolspan, including the results that do not favor it. This page is for anyone deciding whether to use it, and for contributors who want to repeat or beat a result.

| Question | Finding | Details |
|---|---|---|
| Does it save an AI agent tokens or time? | **No.** In two tests the agent used more tokens and took longer with it. | [Below](#does-it-save-an-agent-tokens-or-time) |
| Do shorter lookups fix that? | **Only partly.** They remove most of the extra tokens, not the extra time. They are now the default. | [Below](#do-shorter-lookups-fix-that) |
| Does it help with private code the agent cannot fetch? | **Yes.** Key facts found rose from 36% to 99%. Giving the agent the code itself worked as well, for fewer tokens. | [Below](#does-it-help-with-private-code) |
| Can an agent answer without seeing source code? | **Mostly, but less reliably.** It named 98% of the key facts, but could confirm only 79%, took twice as long, and got one rule wrong. No function body reached it, but names, parameter lists and constant values did. | [Below](#can-an-agent-answer-without-seeing-source-code) |
| Does it help with questions that span many repos? | **Yes, for finding every use of something.** With the all-repo lookup, agents that could clone the repos needed 38 s instead of 64 s and 16% fewer tokens. For other questions, cloning was better. | [Below](#does-it-help-with-questions-that-span-many-repos) |
| Does it help an agent finish coding tasks that span several repos? | **No.** It solved 9 of 19 tasks with it, and the same 9 without. | [Below](#does-it-help-finish-coding-tasks) |
| Does it find the right file for a question in plain words? | **Better, and level with a tool made for this.** The first file `explore` shows is right for 76% of questions, up from 47%, and Semble reaches 76%. On harder questions, written afterwards, it is 23%, and Semble reaches 22%. Without access to the source, as in private mode, it does less well. | [Right file first](right-file-first/summary.md), [first round](plain-language-search/summary.md) |
| Can one YugabyteDB cluster hold many repos? | **Yes, 353 repos** on 3 small nodes, after three problems were fixed. | [Many repos](../docs/yugabytedb-testing.md#many-repos) |
| Does it survive losing a node? | **Yes**, with no lost writes. A frozen node stops work for about 25 seconds. | [Losing a node](../docs/yugabytedb-testing.md#losing-a-node) |
| Does it handle very large repos? | **Yes**, up to the Linux kernel: 28 minutes for the first upload. | [Large repos](../docs/yugabytedb-testing.md#large-repos) |
| Is the shared graph right when uploads crash or overlap? | **Yes**, as far as the model check goes. It found six bugs, all fixed. | [Publish protocol](../verify/publish-protocol/VERIFY.md#findings) |

All tests are from December 2026.

## Still open

- **`callers` still misses uses from other repos.** It often leaves out code that uses a class or function of another repo. `symbolspan uses` finds them by text. See [Many repos](#does-it-help-with-questions-that-span-many-repos).
- **An agent is cheaper or faster with Symbolspan only for finding every use of something across many repos.** In every other setup tested so far it is not.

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

Shorter lookups became the default after 0.1.20. `SYMBOLSPAN_EXPLORE_DETAIL=full` brings the old output back.

The test also found that, outside a project folder, every `explore --repo` call reopened the repo. That took 8 to 17 seconds on Kafka and Kubernetes. It is fixed: a repeated Kafka lookup went from about 10 seconds to 1.

Data and scripts: [`savings-2`](savings-2/), with every question in [`summary.md`](savings-2/summary.md).

## Does it help with private code?

Yes, when the agent has no other way to read the code. The third test used 42 related repos and 8 questions whose answers lie partly or wholly outside the one repo the agent had checked out. Each question ran 3 times with each kind of access (120 runs).

| Average per question | Key facts found | Tokens | Median time |
|---|---|---|---|
| No access to the other repos | 75 of 210 (36%) | 60.9k | 26.4 s |
| **No access, with Symbolspan** | **208 of 210 (99%)** | 89.6k | 55.1 s |
| May clone the other repos | 208 of 210 (99%) | 72.1k | 48.0 s |
| May clone, with Symbolspan | 210 of 210 (100%) | 81.3k | 60.7 s |
| All repos already on disk | 208 of 210 (99%) | 73.0k | 29.7 s |

- **With no access,** Symbolspan found more key facts in all 24 matched pairs. Without it, agents mostly said they could not tell. The facts they did get came from the repo they had.
- **Against having the code,** Symbolspan gave equally complete answers, but used 23% more tokens than repos on disk and took about twice as long.
- **When the agent may clone,** adding Symbolspan used 13% more tokens and was faster in 3 of 24 pairs. In 17 of those 24 runs the agent cloned repos anyway.

So the benefit is reach, not savings. It applies when agents can use the shared graph but cannot clone the code. That is not a way to keep source secret: with `--store-source`, as in this test, anyone who can read the database can read the code.

Data and scripts: [`many-repos-private`](many-repos-private/), with every question in [`summary.md`](many-repos-private/summary.md).

## Can an agent answer without seeing source code?

Mostly. We indexed the same 42 repos twice, with and without `--store-source`, and asked the 8 questions again (36 runs that can be compared, 12 for each way):

| What the agent had | Key facts named | Key facts confirmed | Average tokens | Median time |
|---|---|---|---|---|
| Its own repo, and an index with source | 109 of 109 (100%) | 109 (100%) | 68.2k | 63 s |
| Its own repo, and an index without source | 107 of 109 (98%) | 86 (79%) | 74.6k | 130 s |
| No files at all, and an index without source | 105 of 109 (96%) | 86 (79%) | 73.7k | 136 s |
| Its own repo, no Symbolspan (earlier test) | 42 of 109 (39%) | not graded | 60.9k | 26 s |

"Confirmed" leaves out facts that the answer itself marks as inferred, and facts it gets wrong.

- **What still works:** finding who uses a library or a class, and following calls from repo to repo. Those come from names and links, which the index has.
- **What gets lost:** conditions, numbers, order, and text inside functions. Without source, agents could not say how often a heartbeat is sent, and inferred 5 of 8 event names from function names.
- **One wrong answer, twice.** Asked what a caller gets when the identity service is down, both ways without source expected a 503 error. It is a 401, because of a condition inside a function. Both said the condition was not confirmed. With source, the agent got it right.
- **Slower:** agents made about 40 lookups per question instead of 14, and were slower in all 24 matched pairs.

### What still reaches the model

We kept the full output of all 1,036 lookups made without source and searched it for the 965,000 different lines of function bodies in the 42 repos. **No function body was in it.** The few lines that matched were parameter lists and names. The same search found body lines in 157 of the 164 lookups made with source. The database without source had no stored files.

These did reach it:

- names of repos, files, classes, functions, variables and imports
- parameter lists, with types and default values
- which code calls or uses which, with line numbers
- **the first 100 characters of the value given to a constant or variable**, such as `VIF_PLUGGED = 'network-vif-plugged'`. A password or key written into the code as a constant would be stored in the index and shown.
- comments that the index keeps as descriptions. Python docstrings are mostly not among them, so this corpus shows few. Languages that put such comments above the function may show more.

So an index without source is not a privacy guarantee. An agent that has a repo open can also read its files directly.

Data and scripts: [`without-source`](without-source/), with every question in [`summary.md`](without-source/summary.md), the facts not counted as confirmed in [`unconfirmed.json`](without-source/unconfirmed.json) and the search for source in [`leakcheck.txt`](without-source/leakcheck.txt).

## Does it help with questions that span many repos?

At first only when the agent could not clone them. The same test, by kind of question (median time and average tokens):

| Kind of question | On disk | May clone | May clone, with Symbolspan | No access, with Symbolspan |
|---|---|---|---|---|
| Find every use across 42 repos | 22 s, 59.7k | 64 s, 64.7k | 121 s, 72.6k | **325 s**, 88.3k |
| Follow a flow through several repos | 36 s, 90.3k | 39 s, 84.1k | 50 s, 94.9k | 55 s, 97.9k |
| Explain one shared library | 29 s, 67.0k | 28 s, 65.2k | 42 s, 74.0k | 40 s, 79.1k |

"Find every use" is where a shared index should win, and it did worst. There are two reasons:

- **One repo per lookup.** With no access, agents made 308 lookups per question on average, looping over all 42 repos several times.
- **Uses of other repos' code are not linked.** `symbolspan callers ServiceTokenAuthWrapper` found the class in 1 of the 5 repos that create it. Agents got complete answers by searching for imports instead.

### One lookup over every repo

`symbolspan uses <names...>` (agent tool `spannercg_uses`) removes both. It searches the stored source of every repo in one call. We repeated the three "find every use" questions, 3 times each (27 runs):

| Find every use across 42 repos | Median time | Tokens | Lookups per question |
|---|---|---|---|
| May clone | 64 s | 65.6k | - |
| **May clone, with the all-repo lookup** | **38 s** | 54.9k | 6 |
| **No access, with the all-repo lookup** | **55 s** | 57.7k | 8 |
| No access, with Symbolspan before this lookup | 325 s | 88.3k | 308 |

- **Quality:** every run found every key fact.
- **When the agent may clone,** the lookup used fewer tokens in 8 of 9 matched pairs and was faster in 8 of 9. None of those 9 agents cloned a repo.
- **Repos already on disk** are still fastest: 22 s and 59.7k tokens in the earlier test.
- **It varies by question.** Listing the senders of an API and all their event names took longer with the lookup (76 s against 64 s), with fewer tokens.
- **The first version was much slower:** 222 s. It took one name per call, so agents called it 24 times per question, and each call connected to all 42 databases twice. It now takes up to 10 names and connects once. We made these changes after seeing the first 9 runs, and the questions are the ones that showed the problem. A fair test on new questions is still to be done.

Data: [`all-repo-lookup`](all-repo-lookup/), with every question in [`summary.md`](all-repo-lookup/summary.md) and the first version in [`first-version`](all-repo-lookup/first-version/). The scripts are those of `many-repos-private`. The tested version still showed matching lines of YAML files. The merged one gives only the place, because such lines can hold secrets.

## Does it help finish coding tasks?

No. We gave an agent 19 bug fixes and features from the public benchmark WideSWE. Each needs changes in at least two repos, and hidden tests decide whether it is solved. Each task ran once with Symbolspan 0.1.25 and once without (38 runs).

| Average per task | Without | With | Typical change (95% interval) |
|---|---|---|---|
| Tasks solved | 9 of 19 | 9 of 19 | none |
| Tokens | 140.5k | 130.0k | -7% (-13% to 0%) |
| Time | 581 s | 716 s | +23% (-4% to +59%) |

- **The same tasks were solved both ways.** Where both failed, they mostly failed the same tests.
- **Tokens and time:** both differences could be chance.
- **The tested version is older than the current search.** It does not read function bodies to answer questions in plain words.

Every task, the method and the limits: [`multi-repo-tasks`](multi-repo-tasks/summary.md).

## How the agent tests work

This section is about the tests with questions. The coding tasks have [their own](multi-repo-tasks/summary.md#how-it-was-tested).

- **Agent:** a coding agent on Claude Sonnet (the `sonnet` alias; the tool did not show the exact version), with a new context for each run.
- **Same moment:** the ways of asking one question ran at the same time, six runs at once. In test 3, with and without Symbolspan ran at the same time, eight at once, but the kinds of access ran one after the other so that each could be enforced.
- **Instructions:** the runs with Symbolspan got the text of its own agent skill. `prompt.mjs` prints the exact prompt.
- **Lookups:** they went through `symbolspan explore`, which returns the same text as the MCP tool.
- **Grading:** patterns for key facts, taken from the source by plain search (`questions.json`).
- **Setup:** one YugabyteDB 2025.2.9.1 node on the same 4-core machine as the agents. Source stored, no SCIP files. Test 1 ran on commit b0704e2. Test 2 compared fa7efab, whose lookups are the same as in 0.1.20, with commit e8a7651 for cloned projects and ca23af1 for the others. The data files call the two versions `current` and `short`. Test 3 ran on ab6a852, with shorter lookups. The all-repo lookup ran nine agents at once, on the version that added it. The agents that may clone, with and without it, ran mixed together.
- **Private code, in test 3:** 42 public OpenStack repos under made-up names (`disguise.py`), so that neither memory nor the web could answer. For the runs with no access, the other repos were removed from the machine and the git server was stopped.

### Limits

- The test without source was planned with 72 runs and has 39. The model provider's safety filter stopped 6 runs, all in the second round, so we ended the test early. Four questions have two complete rounds and four have one. The 3 finished runs from incomplete rounds are in the data but not in the tables.
- "Confirmed" in that test is one reader's judgment. The runs without Symbolspan beside it are from test 3, for the same questions and rounds, on another day. The lookups are from commit ea9c27c, which has the all-repo lookup.
- That test tried an index without source as it is today. Hiding constant values or comments as well was not tested.

- Tokens are the size of the agent's context at the end of a run, not the billed total. About 42k to 45k of it in test 1, and 37k in test 2, is there before the agent starts. The difference in the work itself is therefore larger than the percentages show.
- One model, 3 repeats per question, and only questions about reading code. Editing is covered by the [coding tasks](#does-it-help-finish-coding-tasks).
- These are well-known public projects that a model may partly know and an agent can clone in seconds.
- In test 1, the 3 questions without code names were added after seeing early results, because naming code favors plain search.
- In test 2, one test question was looked at while designing the shorter output. For projects that were not cloned, the shorter version also had the `--repo` fix. Three Kafka runs made before that fix were discarded and repeated.
- One run of 0.1.20 in test 2 stalled for 289 seconds for a reason unrelated to its lookup, so that test reports median times.
- In test 3, the git server was on the same machine, so cloning was faster than it is over a network. The runs with no access had only their own repo, without the installed copies of libraries that a real project may have. All 42 repos are mostly Python and from one organization, and a model may recognize the code despite the names. Agents were told to stay in their folder, and their commands were not recorded. One said it saw file names, but not contents, from another run.
- In test 3, the key facts for runs with no access include leads that the agent marked as unconfirmed.
- Token counts, tool calls and times were copied by hand from what the agent tool reported.

### Repeat it

Each folder holds `questions.json`, `prompt.mjs`, `setup.sh`, all answers (`answers.json`), the raw numbers (`runs.csv`) and every lookup's time and size (`symbolspan-calls.tsv`).

To get the published tables from the saved data:

```bash
node benchmarks/savings-1/analyze.mjs
node benchmarks/savings-2/analyze.mjs
node benchmarks/many-repos-private/analyze.mjs
node benchmarks/many-repos-private/analyze.mjs benchmarks/all-repo-lookup
node benchmarks/without-source/analyze.mjs
```

To run the agents again:

1. Build Symbolspan and start a database with `scripts/ci/yugabyte-start.sh 2025.2.9.1-b3 1`. For test 2, build fa7efab and ca23af1 in two folders. For test 3, build ab6a852. For the all-repo lookup, build a version that has `symbolspan uses`, and name the ways `fetch-uses-symbolspan` and `blocked-uses-symbolspan`.
2. Run `setup.sh` with `BENCH_ROOT` set to a folder named `bench`. It clones the projects at exact commits and indexes them. For test 3, also follow the notes at its top about what to remove before each kind of access. It collects commands that were run one by one, and has not been run as a whole.
3. Put `symbolspan-logged.sh` on your `PATH` as `symbolspan`, and set the variables it names.
4. Give each prompt from `prompt.mjs` to a new agent. Record its tokens, tool calls and milliseconds in `runs.csv`, and its answer in `answers.json` under `<question>.<way>.<run>`.
   For the test without source, index the repos into two databases, one with `--store-source` and one with `--no-store-source`, and use the prompts and wrapper in `without-source`. The ways are named `blocked-source-symbolspan`, `blocked-nosource-symbolspan` and `nofiles-nosource-symbolspan`. Then run `leakcheck.py`.
5. Run `analyze.mjs` on the folder with your data.

Expect the same direction, not identical numbers.
