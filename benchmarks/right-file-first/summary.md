# Right file first: reading function bodies

Measured 2026-12-26 and 27, before the change was in a release. It follows [Plain-language search](../plain-language-search/summary.md), where the first file that `explore` shows was right for 67% of questions.

## Result

How often the first file is a right one:

| | Semble's questions (1,013) | New questions (127) | Last questions (74) |
|---|---|---|---|
| `explore`, before | 67% | 28% | 11% |
| `explore`, now | **76%** | **35%** | **23%** |
| `explore`, now, with the optional model | 77% | 39% | 27% |
| `explore`, now, in private mode | 75% | 28% | 7% |
| `query`, before | 72% | 25% | 11% |
| `query`, now | 77% | 37% | 23% |
| `query`, now, with the optional model | 78% | 39% | 27% |
| `query`, now, in private mode | 76% | 29% | 8% |
| [Semble](https://github.com/MinishLab/semble), a tool made for this | 76% | 33% | 22% |

- **The gain needs the text of the files.** That is the case in a checkout, and for a repo uploaded with `--store-source`. Private mode never reads it. There, and for a shared repo without stored source, the gain on Semble's questions stays, but there is none on the other two sets. On the last questions private mode found 5 right files first, against 8 before.
- **It is level with Semble, not clearly ahead.** The differences between the two are within chance on all three sets.
- **The model helps on harder questions only.** On Semble's questions its gain is within chance.

| Difference, `explore` | Semble's questions | New questions | Last questions |
|---|---|---|---|
| Now over before | +8.6 points (5.7 to 11.5) | +7.1 (0.0 to 13.5) | +12.2 (4.1 to 18.9) |
| The model over now | +0.7 (-1.0 to 2.3) | +3.1 (-2.4 to 9.5) | +4.1 (0.0 to 9.6) |
| Now over Semble | +0.1 | +2.4 (-6.9 to 11.6) | +1.4 (-10.1 to 10.8) |

In brackets: 95% intervals over repos.

A right file is among the first five for 96%, 66% and 49% of questions, up from 91%, 53% and 32%.

## The questions

- **Semble's questions** are its own benchmark: 51 repos in languages that Symbolspan indexes. An AI model wrote the questions and labels, so some are wrong.
- **New questions** ([list](new-questions.txt)) are about 13 other projects. For each, files were picked at random and an AI model wrote a question about each file, in other words than the code uses, before any search was run.
- **Last questions** ([list](last-questions.txt)) were made the same way for 10 more projects, after the code was finished. Nothing was changed after seeing their scores, so this is the most independent result. It is also the smallest: one question is 1.4 points.

The weights of the ranking were fitted on the first two sets. Fitted again with whole repos left out, the first file is right for 75% and 35% of the questions on those repos, so the fit explains little of the gain.

The new and last questions name one or a few right files, picked before looking for others that would do as well. The true rates are higher, for all tools.

## What changed, step by step

The first file that `explore` shows, on Semble's questions:

| Step | Right | Cost |
|---|---|---|
| Before | 67% | |
| Read function bodies: a first search picks 100 files, and their text is matched for this one question | 72% | 10 to 50 ms per question on most repos, 0.1 to 0.4 s on the largest. No text is added to an index. |
| Show the files in the order that search ranks them, also when the question is one name | 76% | None |
| Optional: a 17 MB model compares the ten best files with the question by meaning | 77% | About 0.4 s per question and 120 to 150 MB of memory |

## Speed

`explore` was slow on large repos, because each lookup read the whole graph many times. It now takes, for the same questions, in an open session on 4 CPU cores:

| Repo | Symbols | Before | Now | With the model |
|---|---|---|---|---|
| Django | 63,000 | 1.7 to 2.3 s | 0.5 to 1.0 s | 0.9 to 1.4 s |
| Kubernetes | 277,000 | 10.4 to 13.8 s | 1.8 to 2.7 s | 2.4 to 3.1 s |
| VS Code | 528,000 | 20.1 to 25.6 s | 2.6 to 7.0 s | 3.0 to 6.4 s |

The first `explore` of a session is the slowest. The speed work was checked to leave the answers as they were: 1,138 of 1,140 were identical, and in the other two, names that match equally well changed places.

`query` got slower, because it now reads files:

| Repo | One `query`, before | Now | First of a session, before | Now, index new | Now, index kept |
|---|---|---|---|---|---|
| Django | 27 to 49 ms | 110 to 160 ms | 0.4 s | 0.5 s | 0.2 s |
| Kubernetes | 124 to 238 ms | 230 to 440 ms | 1.8 s | 2.2 s | 0.2 s |
| VS Code | 257 to 762 ms | 360 to 900 ms | 3.8 s | 3.9 s | 0.3 s |

The index of names for these questions is now kept in `.spannercg/question-index.db` (4 MB for Django, 39 MB for VS Code), and only changed files are added again. A repo opened from a shared database still builds it once per session.

Memory after the first question, with the index kept: 301 MB on VS Code, down from 465 MB. When the index has to be built, it is as before on VS Code and up to 40 MB more on the others.

## Longer questions on large repos

The 15 questions of [`savings-2`](../savings-2/), each sent to `explore` once. Counted: key facts in the text of that one lookup.

| Repo | Before | Now | With the model |
|---|---|---|---|
| Django | 3 of 17 | 7 | 8 |
| Kafka | 5 of 13 | 7 | 7 |
| Kubernetes | 13 of 23 | 12 | 12 |
| Rails | 9 of 13 | 9 | 10 |
| Tokio | 3 of 12 | 3 | 2 |
| VS Code | 7 of 31 | 8 | 8 |
| **Total** | **40 of 109** | **46** | **47** |

Two questions got worse by one fact each, one on Kubernetes and one on Tokio. Whether agents finish faster or with fewer tokens was not measured.

## What did not help

- **Larger models.** [hs-rerank-1](https://huggingface.co/hindsight-ai/hs-rerank-1) (160 MB) and [gte-reranker-modernbert-base](https://huggingface.co/Alibaba-NLP/gte-reranker-modernbert-base) (150 MB) put the right file first for about 11 points more of the new questions, but for none more of Semble's. Reading 20 file outlines took them 1.1 s and 2.8 s, against 0.3 s for the model chosen. A MiniLM reranker took 0.7 s and gained little.
- **The earlier model**, [blink-code-16M](https://huggingface.co/minishlab/blink-code-16M-int8), which `SYMBOLSPAN_SEARCH_MODEL` used before. The new one replaces it.
- **More complicated ranking.** Decision trees and more features scored no better than a weighted sum.

## Private mode

In private mode no file is read, neither from disk nor from the database. A unit test checks that, and one on a real database checks that lookups show no bodies or values. The kept index holds words from the same names, signatures and comments as the graph next to it.

## Run it again

```bash
# In a work folder. repos.txt lists the projects and commits to clone, each under its short name, in new/ and last/.
B=<symbolspan>/benchmarks; F=$B/right-file-first; S=$B/plain-language-search; mkdir out
python3 $F/make-spec.py $F/last-questions.txt last > spec.json       # or new-questions.txt new
python3 -c "import json; [print(o['dir']) for o in json.load(open('spec.json'))]" | xargs -n1 node $S/index-repo.cjs
node $S/run.cjs <symbolspan>/dist out/now-explore.json explore        # or search
SYMBOLSPAN_SEARCH_MODEL=<model folder> node $S/run.cjs <symbolspan>/dist out/model-explore.json explore
python $S/run-semble.py
python3 $S/score.py out/*.json
```

For Semble's questions, make `spec.json` as [the first test](../plain-language-search/summary.md#run-it-again) does. `scores.csv` has the place of the first right file for every question. `dump-features.cjs` and `fit.py` fit the weights. The model is [LateOn-Code-edge](https://huggingface.co/lightonai/LateOn-Code-edge) (Apache 2.0).
