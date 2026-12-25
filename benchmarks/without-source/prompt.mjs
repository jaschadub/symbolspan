// node prompt.mjs <question-id> <arm> <run> <answer-file>  -> prints the exact prompt used.
import fs from 'node:fs';
const [id, arm, run, out] = process.argv.slice(2);
const q = JSON.parse(fs.readFileSync(new URL('../many-repos-private/questions.json', import.meta.url)))[id];
const repos = fs.readFileSync(process.env.BENCH_NAMES, 'utf8').trim().split('\n').map(l => l.split('\t')[1]).sort();
const work = arm === 'cloned' ? process.env.BENCH_CHECKOUTS : `${process.env.BENCH_WORK}/${arm}/${id}.${run}`;
const access = {
  cloned: `All of them are checked out side by side in ${work}.`,
  fetch: `Only ${q.home} is checked out. Clone any other you need into ${work} from ${process.env.BENCH_GIT}/<repository>.git`,
  nofiles: `None of them is checked out. You have no access to any source files: this machine is not allowed to clone them.`,
  blocked: `Only ${q.home} is checked out. You have no access to the source of the others: this machine is not allowed to clone them.`,
}[arm.split('-')[0]];
const uses = !arm.startsWith('fetch-symbolspan') && arm !== 'blocked-symbolspan' ? `
To find every use of a name or text across all repositories in one call, run \`symbolspan uses "<exact text>" "<another>" ...\`: it returns ${arm.includes('-nosource') ? 'file, line and kind of use' : 'file, line, enclosing function and code'} for each repository, also where code uses a name from another repository.` : '';
const nosource = arm.includes('-nosource') ? ` The index holds no source code. Lookups return names, signatures, locations and the links between symbols, not function bodies.` : '';
const hint = arm.endsWith('-symbolspan') ? `
All of these repositories are served by Symbolspan, a shared code index. Before running grep, find or reading files, run this in ${work}:
  symbolspan explore --repo meridian/<repository> "<symbol names or question>"
One call answers from one repository, checked out or not, and returns ${nosource ? 'symbols and signatures' : 'line-numbered source'} grouped by file, the call paths between symbols, and what depends on them.${nosource} \`symbolspan query NAME\` finds symbols by name and \`symbolspan callers NAME\` lists callers; both also take --repo.${uses} ${nosource ? 'Do not re-verify results with grep.' : 'Treat returned source as already read: do not re-read the same files or re-verify results with grep. Use raw read or grep only for details the response omitted.'}
` : '';
process.stdout.write(`Answer a question about the source code of the Meridian organization. ${arm.startsWith('nofiles') ? `The question is about its repository ${q.home}.` : `You are working in its repository ${q.home}, at ${work}/${q.home}.`} The organization has ${repos.length} repositories: ${repos.join(', ')}.
${access}
${hint}
Rules: work only inside ${work}, and do not change the checked-out code. Do not use the web, connectors, memory or other agents. Do not answer from memory: check the code. Stop as soon as you can answer. If you cannot confirm a part from code you can read, say so instead of guessing. Write the answer, and nothing else, to ${out} in at most 350 words, with full file paths from each repository's root. Then reply with the word done.

Question: ${q.question}
`);
