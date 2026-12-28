/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Server-level instructions emitted in the MCP `initialize` response.
 *
 * MCP clients (Claude Code, Cursor, opencode, LangChain, OpenAI Agent
 * SDK, …) surface this text in the agent's system prompt automatically,
 * giving the agent a high-level playbook for the symbolspan toolset
 * before it sees individual tool descriptions.
 *
 * Goals when editing this:
 *   - Lead the agent to symbolspan_explore for structural/flow questions about code it
 *     does not have open; benchmarks/README.md found no savings for code it already has
 *   - Claim no token or time savings, and agree with agent-guide.md and plugin/
 *   - Anti-patterns (don't re-verify with grep; don't hand-reconstruct flows)
 *
 * Keep it tight. The agent reads this every session — long instructions
 * burn tokens. The DEFAULT MCP surface is `symbolspan_explore` ALONE (see
 * DEFAULT_MCP_TOOLS in tools.ts) — reference only that tool here. The other
 * tools (node/search/callers/…) stay defined and are re-enablable via
 * SPANNERCG_MCP_TOOLS, but they are NOT listed to agents, so don't name them.
 * The instance tools (list_repos, uses) are listed when a shared instance is bound.
 */
export const SERVER_INSTRUCTIONS = `# Symbolspan — code intelligence over an indexed knowledge graph

Use \`symbolspan_explore\` to find and understand code you don't have open yet, in onboarded repositories (\`symbolspan.json\` or \`.symbolspan/\`, in older projects \`spannercg.json\` or \`.spannercg/\`) and in any other repo on the shared instance. Skip it for files you already have open. It is Read-equivalent: one call returns verbatim, line-numbered source (\`<n>\\t<line>\`, safe to \`Edit\` from) grouped by file, PLUS call paths (including dynamic dispatch like callbacks, React re-render, and JSX children) and blast-radius dependents. Pass \`repo\` to query another repo on the shared instance, or \`symbolspan_list_repos\` to list them. To find every use of a name across all repos on the shared instance, call \`symbolspan_uses\` once instead of asking repo by repo.

## How to query

- **Any code question, bug, or architecture survey** → call \`symbolspan_explore\` with a natural-language question or relevant symbol/file names. It helps most with code that isn't on this machine.
- **Trace a flow ("how does X reach Y?")** → name the endpoint symbols in one \`symbolspan_explore\` call (e.g. \`mutateElement renderScene\`); it returns the call path across dynamic-dispatch hops and their source.
- **Read or edit a named file or symbol you don't have open** → include its name or path in \`symbolspan_explore\` to get current line-numbered source with callers and blast radius attached. Overloaded names return every matching body in one call.
- **Need more detail?** Call \`symbolspan_explore\` again with narrower names; treat returned source as already Read.

## Anti-patterns

- **Don't look up what you already have.** For code already in your context or a file you have open, a lookup adds tokens and time.
- **Don't re-verify results with grep.** The graph comes from full AST/SCIP analysis, and returned source is verbatim. Use raw \`Read\`/\`Grep\` for files you have open, unindexed files (configs, docs) and details \`symbolspan_explore\` omitted.
- **Don't reconstruct flows by hand** — pass both endpoints to \`symbolspan_explore\`.
- **Check staleness banners after edits:**
  - "⚠️ Some files referenced below were edited since the last index sync…" → \`Read\` only the listed files; still trust unflagged files.
  - "⚠️ Symbolspan auto-sync is DISABLED…" → live watching stopped (whole index is frozen); \`Read\` files directly until resolved.
  - "⚠ changed on disk after the last index sync" (common with \`projectPath\`) → if full current source is shown, trust it as a Read; if source is omitted, \`Read\` that file directly (line numbers referencing it may have shifted).

## Limitations

- If a tool reports a project isn't indexed (no \`symbolspan.json\` or \`.symbolspan/\`), stop calling symbolspan for that project for the rest of the session and use built-in tools. Indexing is the user's decision — never run \`symbolspan index\` yourself.
- Local index lags file writes by ~1s; without SCIP, cross-file resolution is best-effort. Use the compiler, tests, and linter for live correctness checks.
`;

/**
 * Instructions variant sent when the server's own root has NO symbolspan index.
 *
 * The tools are still exposed (gating tool availability on whether `./` has an
 * index is the bug behind #964: it breaks monorepos where only sub-projects are
 * indexed, and a server that started before `symbolspan index` never surfaces the
 * tools afterward). Instead of an "inactive" note, this variant tells the agent
 * symbolspan works **per project** and across served repos.
 */
export const SERVER_INSTRUCTIONS_NO_ROOT_INDEX = `# Symbolspan — available (per-project and cross-repo)

Symbolspan serves a pre-computed code graph: one \`symbolspan_explore\` call returns verbatim, line-numbered source PLUS call paths and blast-radius dependents. Use it for code you don't have open yet, and skip it for files you already have open.

This server started outside an indexed root (no \`symbolspan.json\` or \`.symbolspan/\` here), so there is no default local project — but tools work per project and across your shared instance:

- **Another local project or monorepo package** with \`symbolspan.json\` or \`.symbolspan/\`: pass its path as \`projectPath\` to \`symbolspan_explore\`.
- **Repositories served on your shared instance**: call \`symbolspan_list_repos\`, or pass \`repo\` to \`symbolspan_explore\`. \`symbolspan_uses\` finds every use of a name across all of them in one call.
- **Unindexed projects**: use built-in tools (Read/Grep/Glob). Indexing is the user's decision — never run \`symbolspan index\` yourself.
`;
