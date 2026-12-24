// node prompt.mjs <question-id> <with|without> <answer-file>  -> prints the exact prompt used.
import fs from 'node:fs';
const [id, arm, out] = process.argv.slice(2);
const q = JSON.parse(fs.readFileSync(new URL('./questions.json', import.meta.url)))[id];
const root = process.env.BENCH_ROOT ?? '/bench';
const dir = `${root}/${arm === 'with' ? 'repos' : 'plain'}/${q.repo}`;
const hint = arm === 'with' ? `
This repository is onboarded to Symbolspan. Before running grep, find or reading files, run this in the repository folder:
  symbolspan explore "<symbol names or question>"
One call returns line-numbered source grouped by file, the call paths between symbols, and what depends on them. Treat returned source as already read: do not re-read the same files or re-verify results with grep. Use raw read or grep only for details the response omitted.
` : '';
process.stdout.write(`Answer a question about the source code in ${dir}.
${hint}
Rules: work read-only and only inside that folder. Do not use the web, connectors, memory or other agents. Do not answer from memory: check the code. Stop as soon as you can answer. Write the answer, and nothing else, to ${out} in at most 300 words, with full file paths from the repository root. Then reply with the word done.

Question: ${q.question}
`);
