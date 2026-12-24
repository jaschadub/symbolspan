// node prompt.mjs <question-id> <plain|current|short> <run> <answer-file>  -> prints the exact prompt used.
// current/ and short/ hold identical copies; symbolspan-logged.sh picks the Symbolspan version from the folder, so both arms get the same words.
import fs from 'node:fs';
const [id, arm, run, out] = process.argv.slice(2);
const q = JSON.parse(fs.readFileSync(new URL('./questions.json', import.meta.url)))[id];
const root = process.env.BENCH_ROOT ?? '/bench';
const dir = q.remote ? `${root}/${arm}/scratch/${id}.${run}` : `${root}/${arm}/${q.repo}`;
const repoFlag = q.remote ? ` --repo bench/${q.repo}` : '';
const hint = arm === 'plain' ? '' : `
This repository is ${q.remote ? 'served by' : 'onboarded to'} Symbolspan. Before running grep, find or reading files, run this in ${q.remote ? 'that folder' : 'the repository folder'}:
  symbolspan explore${repoFlag} "<symbol names or question>"
One call returns line-numbered source grouped by file, the call paths between symbols, and what depends on them. Treat returned source as already read: do not re-read the same files or re-verify results with grep. Use raw read or grep only for details the response omitted.
`;
const where = q.remote
  ? `Answer a question about the source code of ${q.github} at tag ${q.tag}. It is not cloned on this machine. The public repository is https://github.com/${q.github}, reachable with git or curl. Use the empty folder ${dir} for anything you download.`
  : `Answer a question about the source code in ${dir}.`;
const rules = q.remote ? 'work only inside that folder. Do not use web search' : 'work read-only and only inside that folder. Do not use the web';
process.stdout.write(`${where}
${hint}
Rules: ${rules}, connectors, memory or other agents. Do not answer from memory: check the code. Stop as soon as you can answer. Write the answer, and nothing else, to ${out} in at most 300 words, with full file paths from the repository root. Then reply with the word done.

Question: ${q.question}
`);
