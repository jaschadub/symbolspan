## Symbolspan

In repositories onboarded to Symbolspan (a `symbolspan.json` file or `.symbolspan/` directory exists at the repo root, or their older names `spannercg.json` and `.spannercg/`), or when the user asks about another onboarded repository by name, use `symbolspan_explore` to find and understand code you don't have open yet. Skip it for files you already have open:

- **Questions, call flows, and blast radius**: call `symbolspan_explore` with a natural-language question or symbol/file names. One call returns verbatim line-numbered source (safe to edit from), call paths including dynamic dispatch, and dependents.
- **Other repositories on the shared database**: pass `repo` to `symbolspan_explore`, or call `symbolspan_list_repos` to list available repositories.
- **Every use of a name across all repositories**: call `symbolspan_uses` once instead of asking repository by repository.
- **Not configured yet**: if Symbolspan reports this machine is not connected to a database, use the `symbolspan-setup` skill to guide the user through one-time setup.

If the current repository has none of these and the question is local to it, skip Symbolspan and use your built-in tools.

Up to Symbolspan 0.1.25 the tools are called `spannercg_explore`, `spannercg_uses` and `spannercg_list_repos`. Use the names in your tool list.
