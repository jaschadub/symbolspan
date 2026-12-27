# Coding tasks that span several repos

Measured 2026-12-27 with Symbolspan 0.1.25. That version does not read function bodies to answer questions in plain words, which came [later](../right-file-first/summary.md).

## Result

Symbolspan did not help the agent finish more work. On 19 tasks, it solved 9 with Symbolspan and the same 9 without.

| Average per task | Without | With | Typical change (95% interval) | Chance |
|---|---|---|---|---|
| Tasks solved | 9 of 19 | 9 of 19 | none | |
| Tokens | 140.5k | 130.0k | -7% (-13% to 0%) | 7% |
| Time | 581 s | 716 s | +23% (-4% to +59%) | 14% |
| Tool calls | 22.2 | 23.8 | +8% (-8% to +28%) | 37% |
| Tests for the requested change that pass | 78% | 82% | +3 points (-5 to +14) | 63% |

"Chance" is how often a gap this large would show up if Symbolspan made no difference. The typical change compares the two runs of each task, so it differs from the change of the averages.

- **Solved tasks:** no task was solved one way only. If every task is equally likely to turn out differently, that likelihood is probably below 15%. A smaller effect may exist.
- **Tokens and time:** neither difference is certain. The time varies a lot, and lookups took only 4 s per run.
- **Lookups:** 3 per run, and at least one in each.

## Why nothing changed

Ten tasks were solved neither way. In 4 of them the two runs failed exactly the same tests, and in 4 more mostly the same ones ([list](failed-tests.txt)). Our reading, which this test cannot prove: the agent found the right code either way, but missed an exact behavior that the tests expect.

## Every task

A task is solved when all hidden tests pass in every repo that needed a change. "Tests" is the share of tests for the requested change that pass.

| Task | Kind | Solved, both ways | Tests, without | Tests, with | Tokens, without | Tokens, with | Seconds, without | Seconds, with | Lookups |
|---|---|---|---|---|---|---|---|---|---|
| Django | bug fix | yes | 100% | 100% | 87k | 72k | 322 | 265 | 3 |
| Expo | bug fix | yes | 100% | 100% | 95k | 99k | 208 | 350 | 6 |
| Hugging Face | feature | yes | 100% | 100% | 233k | 185k | 795 | 757 | 2 |
| Mapbox | bug fix | yes | 100% | 100% | 111k | 96k | 418 | 413 | 2 |
| MongoDB | bug fix | yes | 100% | 100% | 86k | 74k | 191 | 150 | 3 |
| MUI | bug fix | yes | 100% | 100% | 66k | 95k | 126 | 360 | 3 |
| PingCAP | bug fix | yes | 100% | 100% | 192k | 200k | 1,379 | 2,271 | 2 |
| Prisma | feature | yes | 100% | 100% | 120k | 143k | 134 | 675 | 6 |
| Rails | bug fix | yes | 100% | 100% | 80k | 63k | 99 | 71 | 3 |
| Sentry | feature | no | 89% | 89% | 126k | 96k | 418 | 191 | 4 |
| Ansible | feature | no | 87% | 87% | 215k | 172k | 2,001 | 1,081 | 5 |
| Nextcloud | feature | no | 81% | 81% | 178k | 173k | 403 | 476 | 1 |
| Kubernetes | bug fix | no | 73% | 73% | 113k | 111k | 1,710 | 3,360 | 4 |
| Dify | feature | no | 71% | 71% | 200k | 156k | 868 | 1,080 | 1 |
| IPFS | bug fix | no | 60% | 80% | 152k | 131k | 56 | 125 | 3 |
| Home Assistant | bug fix | no | 57% | 57% | 89k | 82k | 352 | 390 | 2 |
| Docker | feature | no | 54% | 14% | 116k | 116k | 195 | 317 | 2 |
| Storybook | feature | no | 18% | 18% | 223k | 209k | 988 | 805 | 3 |
| Prettier | feature | no | 0% | 82% | 187k | 197k | 382 | 462 | 2 |

## How it was tested

- **Tasks:** [WideSWE](https://github.com/ZJU-ACES-ISE/WideSWE) (commit 1ed82442) has 120 public tasks, each needing changes in at least two repos. We used its own sandboxes, without internet access, and its hidden tests.
- **Choice of tasks:** fixed before any run ([`pick.py`](setup/pick.py)). The tasks were put in an order that depends only on their names, and one was taken per project family, up to 10 bug fixes and 10 features. A task was skipped if its official solution failed on our machine or the untouched code passed.
- **Agent:** Claude Sonnet (the `sonnet` alias; the tool did not show the exact version), one run per task each way. Both runs of a task started together, with the same request.
- **With Symbolspan:** the agent also got a `symbolspan` command with `explore` and `uses`, and the text of the agent skill ([`prompt.py`](setup/prompt.py)). All related repos were indexed with their source, up to 22 per task, on PostgreSQL 18. Indexing is not counted in the times.

## Limits

- One model, one run per task each way, and the command line instead of the agent tools.
- 19 tasks instead of 20. The last one, Elastic, was dropped before any run, because WideSWE does not download a version of a repo that the task needs.
- Nine tasks were [skipped](setup/skipped-tasks.txt) because their official solution failed on our machine, mostly over blocked downloads and missing packages.
- The machine had 4 cores and did other work during the runs, so the times are rough. Tokens, tool calls and times were copied by hand from what the agent tool reported.
- Three runs were discarded before they were scored, and repeated: both of Prisma, whose sandbox had no packages, and the one of Nextcloud with Symbolspan, whose database was down.
- Five runs were scored again after a setup step failed, not a test: Expo with Symbolspan, and both of Docker and of IPFS.
- From Nextcloud's repeated run on, we checked that no run had read the solution or the hidden tests, and none had. The runs of Expo, Mapbox, Django, Docker and IPFS, and Nextcloud's run without Symbolspan, were not checked. One run with Symbolspan, of Prettier, saw folder names of the benchmark's cache.
- Small changes were needed to run WideSWE on our network ([patch](setup/benchmark-changes.patch), [Docker wrapper](setup/docker-wrapper.sh)). Its scoring is unchanged.

## Found along the way

- When the database was down, `explore`, `node` and `uses` printed "unreachable" but reported success.
- Indexing can be slow: 28 minutes for Kubernetes autoscaler and 17 for Kibana, on the busy machine.

## Data

- [`runs.csv`](runs.csv): every run. [`symbolspan-calls.tsv`](symbolspan-calls.tsv): every lookup.
- `python3 benchmarks/multi-repo-tasks/analyze.py` prints the numbers of the first table.
- [`setup/`](setup/) holds the scripts as they were used, with the paths of our machine. They show what was done, and need changes to run elsewhere.
