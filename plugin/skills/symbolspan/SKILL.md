---
name: symbolspan
description: >-
  Answer "how does X work", locate code, trace call paths, and check blast
  radius using the Symbolspan code graph (`symbolspan_explore`,
  `symbolspan_uses` and `symbolspan_list_repos`) in repositories onboarded to Symbolspan (`symbolspan.json`
  or `.symbolspan/`, in older projects `spannercg.json` or `.spannercg/`), or when asked about another repository served on the shared
  Symbolspan instance. Skip in repositories that are not onboarded.
license: MIT
---

# Using Symbolspan

Use the `symbolspan_explore` MCP tool to find and understand code you don't have open yet, whenever:
- The current repository has a `symbolspan.json` file or a `.symbolspan/` directory at its root, or their older names `spannercg.json` and `.spannercg/`, OR
- The user names another repository served on the shared Symbolspan instance.

If the current repository has none of these and the question is local to it, skip Symbolspan and use your built-in file search and read tools. Skip it too for files you already have open: a lookup there adds tokens and time.

Up to Symbolspan 0.1.25 the tools are called `spannercg_explore`, `spannercg_uses` and `spannercg_list_repos`. Use the names in your tool list.

## Querying the graph

1. **Understand a feature, bug, or architecture** — call `symbolspan_explore` with a natural-language question or the relevant symbol/file names. One call returns verbatim line-numbered source grouped by file (safe to edit from directly), call paths between symbols (including dynamic dispatch), and a blast-radius summary of dependents.
2. **Trace a flow from A to B** — pass the endpoint symbol names in a single `symbolspan_explore` query (for example, `submitPayment writeLedgerEntry`) instead of reconstructing the path by hand.
3. **Query a repository you have not cloned** — call `symbolspan_list_repos` to see what the shared instance serves, then call `symbolspan_explore` with `repo: "<repo-id>"`.
4. **Find every use of something across all repositories** — call `symbolspan_uses` once with up to 10 names or texts (a class, function, package, event name, or URL path) instead of asking repository by repository. It matches whole words exactly and says which repositories it could not search.
5. **Query a sub-project or second local checkout** — pass its directory path as `projectPath`.
6. **CLI fallback (when MCP tools are unavailable)** — run `npx -y symbolspan@0.1.27 explore "<symbol names or question>"` or `npx -y symbolspan@0.1.27 uses <names...>`.

## Handling tool output

- **Treat returned source as already read** — do not re-read the same files or re-verify graph results with grep. Use raw read/grep for files you have open, unindexed files (configs, docs) and details the response omitted.
- **Check staleness warnings** — if a response flags specific files as modified or drifted since the last sync, read only those flagged files directly; trust everything else in the response.
- **If the machine is not connected yet** — hand off to the `symbolspan-setup` skill to guide the user through one-time setup.
- **Never index on the user's behalf** — if a project is not indexed, fall back to built-in tools and only mention `symbolspan index` if the user asks.
