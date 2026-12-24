// node analyze.mjs [data-dir]  -> grades every saved answer and prints the summary tables.
import fs from 'node:fs';
const dir = process.argv[2] ?? import.meta.dirname;
const qs = JSON.parse(fs.readFileSync(new URL('./questions.json', import.meta.url)));
const answers = JSON.parse(fs.readFileSync(`${dir}/answers.json`));
const runs = fs.readFileSync(`${dir}/runs.csv`, 'utf8').trim().split('\n').slice(1).map(l => {
  const [question, arm, run, tok, tools, ms] = l.split(',');
  const text = answers[`${question}.${arm}.${run}`];
  const facts = Object.entries(qs[question].facts), missed = facts.filter(([, re]) => !new RegExp(re).test(text)).map(([n]) => n);
  return { question, arm, run: +run, tok: +tok, tools: +tools, s: ms / 1000, found: facts.length - missed.length, of: facts.length, missed };
});
const lookups = fs.readFileSync(`${dir}/symbolspan-calls.tsv`, 'utf8').trim().split('\n').map(l => l.split('\t')).map(c => {
  const m = c[1].match(/((?:blocked|fetch)(?:-uses)?)-symbolspan\/([a-z-]+)\.(\d)/); return { arm: `${m[1]}-symbolspan`, question: m[2], run: +m[3], s: +c[3], bytes: +c[4] };
});
const ARMS = [['cloned', 'All repos on disk'], ['fetch', 'May clone'], ['fetch-symbolspan', 'May clone, with Symbolspan'], ['blocked', 'No access'], ['blocked-symbolspan', 'No access, with Symbolspan'],
  ['fetch-uses-symbolspan', 'May clone, with the all-repo lookup'], ['blocked-uses-symbolspan', 'No access, with the all-repo lookup']];
const mean = a => a.reduce((x, y) => x + y, 0) / a.length, sum = a => a.reduce((x, y) => x + y, 0);
const median = a => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const k = x => (x / 1000).toFixed(1) + 'k', f1 = x => x.toFixed(1);
const row = (name, sel) => {
  const r = runs.filter(sel); if (!r.length) return;
  const toks = r.map(x => x.tok), l = lookups.filter(sel);
  console.log(`| ${name} | ${sum(r.map(x => x.found))}/${sum(r.map(x => x.of))} (${Math.round(100 * sum(r.map(x => x.found)) / sum(r.map(x => x.of)))}%) | ${k(mean(toks))} (${k(Math.min(...toks))}-${k(Math.max(...toks))}) | ${f1(median(r.map(x => x.s)))} | ${f1(mean(r.map(x => x.s)))} | ${f1(mean(r.map(x => x.tools)))} | ${l.length ? f1(l.length / r.length) : '-'} |`);
};
const head = t => console.log(`\n### ${t}\n\n| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |\n|---|---|---|---|---|---|---|`);
head('Overall'); for (const [a, n] of ARMS) row(n, r => r.arm === a);
for (const kind of [...new Set(Object.values(qs).map(q => q.kind))]) { head(kind[0].toUpperCase() + kind.slice(1)); for (const [a, n] of ARMS) row(n, r => r.arm === a && qs[r.question].kind === kind); }
for (const q of Object.keys(qs)) { head(q); for (const [a, n] of ARMS) row(n, r => r.arm === a && r.question === q); }
console.log('\n### Matched pairs\n');
for (const [a, b] of [['fetch-symbolspan', 'fetch'], ['blocked-symbolspan', 'blocked'], ['blocked-symbolspan', 'cloned'], ['blocked-symbolspan', 'fetch'], ['fetch-uses-symbolspan', 'fetch'], ['blocked-uses-symbolspan', 'fetch']]) {
  let n = 0, t = 0, s = 0, g = 0, e = 0;
  for (const r of runs.filter(r => r.arm === a)) { const o = runs.find(x => x.arm === b && x.question === r.question && x.run === r.run); if (!o) continue; n++; t += r.tok < o.tok; s += r.s < o.s; g += r.found > o.found; e += r.found === o.found; }
  if (n) console.log(`- ${a} against ${b}, ${n} pairs: fewer tokens in ${t}, faster in ${s}, more key facts in ${g}, equally many in ${e}`);
}
console.log('\n### Missed facts\n'); for (const r of runs) if (r.missed.length && r.arm !== 'blocked') console.log(`- ${r.question} ${r.arm} ${r.run}: ${r.missed.join(', ')}`);
