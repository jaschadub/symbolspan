# Plain-language search: before, after, and against Semble

Measured 2026-12-26, before the new ranking was in a release. [Right file first](../right-file-first/summary.md) is the next round. The search model tested here is no longer supported: another one replaced it.

The questions are the search benchmark of [Semble](https://github.com/MinishLab/semble) (MIT, commit b470e83): 1,251 questions on 63 open-source repos, each with the files that answer it. An AI model wrote the questions and labels, so they may contain mistakes. The score is NDCG@10 over files: 1.0 means all right files come first, 0 means none is in the first ten.

Symbolspan does not index Bash, Elixir, Haskell or Zig. The main numbers leave out those 12 repos, which leaves 51 repos and 1,013 questions.

## Result

| | Score | First file is right | A right file in the first 5 | Score on all 63 repos |
|---|---|---|---|---|
| `query`, before | 0.686 | 54% | 81% | 0.555 |
| `query`, new ranking | 0.827 | 72% | 93% | 0.669 |
| `query`, new ranking and search model | 0.842 | 74% | 94% | 0.681 |
| `explore`, before | 0.626 | 47% | 77% | 0.507 |
| `explore`, new ranking | 0.794 | 67% | 91% | 0.643 |
| `explore`, new ranking and search model | 0.809 | 69% | 93% | 0.655 |
| Semble | 0.856 | 75% | 97% | 0.857 |

For `explore`, the order is that of the files whose code is shown, then of the files only mentioned.

| Difference | Mean | 95% interval over repos | Repos that improved |
|---|---|---|---|
| New ranking, `query` | +0.141 | 0.112 to 0.171 | 45 of 51 |
| New ranking, `explore` | +0.169 | 0.126 to 0.218 | 47 of 51 |
| Adding the model, `query` | +0.015 | 0.006 to 0.024 | 32 of 51 |
| Adding the model, `explore` | +0.015 | 0.007 to 0.024 | 34 of 51 |
| Semble over the new ranking | +0.030 | 0.007 to 0.052 | 29 of 51 |
| Semble over the new ranking and model | +0.015 | -0.005 to 0.036 | 29 of 51 |

One-word questions (a symbol name) go through the old search and did not change: 0.936 for `query`.

Wrong answers were studied only on half of the repos. The gain is about the same on the other half (`query` 0.728 to 0.831, `explore` 0.638 to 0.797). Semble's authors developed their rules on the same questions, so both tools may do less well elsewhere.

## Where the gain comes from

Tried outside the product first, on the same 1,013 questions:

| Search | Score |
|---|---|
| Names split into words and stemmed, groups of symbols, no rules | 0.709 |
| The same with Semble's ranking rules | 0.807 |
| One entry per symbol, keeping the word-match scores | 0.834 |
| The same with the search model | 0.850 |
| Groups of symbols, but function bodies included | 0.840 |
| The same with the search model | 0.862 |

Reading function bodies adds about 0.03. The prototype leaves them out: Symbolspan does not store source in the shared graph by default, and private mode must not.

## Longer questions on large repos

The 15 questions of [`savings-2`](../savings-2/), written for another test, sent word for word to `explore` once. Counted: key facts that one lookup's text contains.

| Repo | Before | New ranking | With model |
|---|---|---|---|
| Django | 3 of 17 | 3 | 6 |
| Kafka | 2 of 13 | 5 | 5 |
| Kubernetes | 11 of 23 | 13 | 11 |
| Rails | 1 of 13 | 9 | 9 |
| Tokio | 3 of 12 | 3 | 4 |
| VS Code | 4 of 31 | 7 | 10 |
| **Total** | **24 of 109** | **40** | **45** |

It is not better everywhere. "Which functions can put a Deployment onto the controller's work queue" went from 7 to 6 of 9 facts. It first dropped to 3, and three changes brought it back:

- "Excluding tests" no longer counts as a question about tests.
- A folder named in the question now ranks first.
- `explore` names up to 20 symbols of the best file, not 6. This makes the average answer 2% longer.

These changes were made after looking at this question, so its score is no longer an independent result. The three missing functions are a gap in the call graph, not in the ranking: they call `dc.enqueueDeployment`, a field that holds the function `enqueue`, and the graph has no link for that. The old ranking listed their names by chance and did not show that they enqueue anything.

This says how good one lookup is. Whether agents then finish faster or with fewer tokens was not measured.

## Speed and memory

Milliseconds for one `query` in an open session, on 4 CPU cores:

| Repo | Symbols | Before | New ranking | First question |
|---|---|---|---|---|
| Django | 63,000 | 16 | 4 | 320 |
| Kubernetes | 277,000 | 95 | 6 | 1,843 |
| VS Code | 528,000 | 298 | 58 | 3,498 |

- The index for questions lives in memory or a temporary file. It is built at the first question and built again at the first question after the code changed. On the command line that is once per `query` or `explore`.
- `explore` takes as long as before.
- The model file is 17 MB. With it, the first question takes 11 s on Kubernetes and 21 s on VS Code, and VS Code needs about 300 MB more memory.

## Private mode

Checked on PostgreSQL 16 with a small repo: in private mode, words from default values, constant values and function bodies find nothing, and with `"no-comments"` neither do words from comments. The index is built from the symbols in the shared graph, which no longer hold them.

## Run it again

```bash
# in a work folder, with Semble cloned and its test repos fetched (its benchmarks/sync_repos.py)
S=<symbolspan>/benchmarks/plain-language-search; mkdir out
python3 $S/make-spec.py <semble> ~/.cache/semble-bench > spec.json
python3 -c "import json; [print(o['dir']) for o in json.load(open('spec.json'))]" | xargs -n1 node $S/index-repo.cjs
node $S/run.cjs <symbolspan>/dist out/plain-search.json search      # or explore
SYMBOLSPAN_PLAIN_LANGUAGE=0 node $S/run.cjs <symbolspan>/dist out/base-search.json search
SYMBOLSPAN_SEARCH_MODEL=<model folder> node $S/run.cjs <symbolspan>/dist out/model-search.json search
python $S/run-semble.py
python3 $S/score.py out/*.json; python3 $S/compare.py
```

`scores.csv` has the score of every question. `ablation.py` tries mixes of word search and model, and `long-questions.cjs` runs the longer questions. The model is [blink-code-16M-int8](https://huggingface.co/minishlab/blink-code-16M-int8) (MIT).
