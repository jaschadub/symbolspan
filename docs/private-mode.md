# Private mode: keep source code away from the model

With private mode on, agents answer from the structure of a repo: names, types, locations and links. Lookups never return function bodies or values, and the shared database doesn't hold them. It works the same on every database.

It needs Symbolspan 0.1.23 or later. Older versions ignore the setting and publish code, so update every machine and CI job that publishes the repo first.

## Turn it on

Set `privateMode` in the repo's `symbolspan.json`, commit it, and publish:

```json
{ "repoId": "acme/payments-service", "privateMode": true }
```

```bash
symbolspan index   # the first time
symbolspan sync    # for a repo that is already published
```

The first `sync` after a change of the setting uploads every file again and removes what the graph held before. An agent that is already running can still return code for a few seconds after that.

To leave out comments as well, use `"privateMode": "no-comments"`.

To check that it is on, look a function up. The answer has its location and links but no body, and says that private mode is on:

```bash
symbolspan explore <a function name> --repo <repo>
```

## What reaches the model

| | Reaches the model |
|---|---|
| Function bodies | No, also not from a checkout on your machine |
| Values of variables and constants, default values, text and numbers in signatures | No |
| Comments that describe a symbol | Yes, unless you set `"privateMode": "no-comments"` |
| Names of files, symbols, parameters, types, imported modules and routes | Yes |
| Which symbol uses which, with line numbers | Yes |

## How the setting works

The graph remembers the setting, so a clone or CI job without it can't publish code by accident, and `--store-source` has no effect.

To turn it off, set `"privateMode": false` and run `sync`. Removing the line isn't enough.

The environment variable `SYMBOLSPAN_PRIVATE_MODE` (`1`, `0` or `no-comments`) overrides the file for one machine or job (up to 0.1.25 it is called `SPANNERCG_PRIVATE_MODE`, and the new name does nothing there). On a reader's machine it applies to every repo.

## Stop the agent from opening the files

Private mode covers Symbolspan's answers only. An agent that can open the files can still read them, so close that way too:

- The dependable way is to run the agent where the code isn't: in an empty folder, a container or a machine without the checkout. Name the repo in your question, and the agent looks it up in the shared graph.
- If the agent must run in the checkout, deny its file reading, search and shell tools for that folder in the agent's own permission settings. Blocking only the file reading tool isn't enough, because a shell can print a file.

## Limits

**It isn't a guarantee of secrecy.** Names and comments can give things away, and database backups made before you turned it on still hold what was there.

**Questions in plain words find less.** Search reads function bodies to answer them, but not in private mode, and on harder questions it finds the right file [less often](../benchmarks/right-file-first/summary.md#result).

**Answers get less exact.** In [our test](../benchmarks/README.md#can-an-agent-answer-without-seeing-source-code), agents without source still found nearly all the key facts, but could confirm fewer of them, took about twice as long, and got one rule wrong because it was a condition inside a function.
