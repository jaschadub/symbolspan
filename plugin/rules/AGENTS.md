## Symbolspan

In repositories onboarded to Symbolspan (a `spannercg.json` file or `.spannercg/` directory exists at the repo root), or when the user asks about another onboarded repository by name, reach for `spannercg_explore` BEFORE grep, find, or reading source files:

- **Questions, call flows, and blast radius**: call `spannercg_explore` with a natural-language question or symbol/file names. One call returns verbatim line-numbered source (safe to edit from), call paths including dynamic dispatch, and dependents.
- **Other repositories on the shared database**: pass `repo` to `spannercg_explore`, or call `spannercg_list_repos` to list available repositories.
- **Every use of a name across all repositories**: call `spannercg_uses` once instead of asking repository by repository.
- **Not configured yet**: if Symbolspan reports this machine is not connected to a database, use the `symbolspan-setup` skill to guide the user through one-time setup.

If the current repository has neither `spannercg.json` nor `.spannercg/` and the question is local to it, skip Symbolspan and use your built-in tools.
