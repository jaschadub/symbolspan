// node analyze.mjs  -> grades the saved answers and prints the summary tables. Counts only the rounds in which all three ways
// finished, and adds the runs without Symbolspan from many-repos-private for the same questions and rounds.
// "Confirmed" leaves out facts that the answer marks as inferred or gets wrong. That is one reader's judgment, in unconfirmed.json.
import fs from 'node:fs';
const dir = import.meta.dirname, base = `${dir}/../many-repos-private`;
const qs = JSON.parse(fs.readFileSync(`${base}/questions.json`));
const unconfirmed = JSON.parse(fs.readFileSync(`${dir}/unconfirmed.json`));
const load = dir => { const answers = JSON.parse(fs.readFileSync(`${dir}/answers.json`)); return fs.readFileSync(`${dir}/runs.csv`, 'utf8').trim().split('\n').slice(1).map(l => {
  const [question, arm, run, tok, tools, ms] = l.split(',');
  const text = answers[`${question}.${arm}.${run}`];
  const facts = Object.entries(qs[question].facts), missed = facts.filter(([, re]) => !new RegExp(re).test(text)).map(([n]) => n);
  return { question, arm, run: +run, tok: +tok, tools: +tools, s: ms / 1000, found: facts.length - missed.length, firm: facts.length - missed.length - (unconfirmed[`${question}.${arm}.${run}`]?.length ?? 0), of: facts.length, missed };
}); };
const all = load(dir), whole = r => all.filter(x => x.question === r.question && x.run === r.run).length === 3;
const runs = [...load(base).filter(r => r.arm === 'blocked' && whole(r)), ...all.filter(whole)];
console.log(`${all.length} finished runs, ${all.filter(whole).length} of them in complete rounds.`);
const lookups = fs.readFileSync(`${dir}/symbolspan-calls.tsv`, 'utf8').trim().split('\n').map(l => l.split('\t')).map(c => {
  const m = c[1].match(/((?:blocked|nofiles)-(?:source|nosource))-symbolspan\/([a-z-]+)\.(\d)/); return { arm: `${m[1]}-symbolspan`, question: m[2], run: +m[3], s: +c[3], bytes: +c[4] };
}).filter(whole);
const ARMS = [['blocked-source-symbolspan', 'Own repo on disk, index with source'], ['blocked-nosource-symbolspan', 'Own repo on disk, index without source'],
  ['nofiles-nosource-symbolspan', 'Nothing on disk, index without source'], ['blocked', 'Own repo on disk, no Symbolspan (earlier test)']];
const mean = a => a.reduce((x, y) => x + y, 0) / a.length, sum = a => a.reduce((x, y) => x + y, 0);
const median = a => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const k = x => (x / 1000).toFixed(1) + 'k', f1 = x => x.toFixed(1);
const row = (name, sel) => {
  const r = runs.filter(sel); if (!r.length) return;
  const toks = r.map(x => x.tok), l = lookups.filter(sel);
  console.log(`| ${name} | ${sum(r.map(x => x.found))}/${sum(r.map(x => x.of))} (${Math.round(100 * sum(r.map(x => x.found)) / sum(r.map(x => x.of)))}%) | ${name.includes('no Symbolspan') ? '-' : `${sum(r.map(x => x.firm))} (${Math.round(100 * sum(r.map(x => x.firm)) / sum(r.map(x => x.of)))}%)`} | ${k(mean(toks))} (${k(Math.min(...toks))}-${k(Math.max(...toks))}) | ${f1(median(r.map(x => x.s)))} | ${f1(mean(r.map(x => x.s)))} | ${f1(mean(r.map(x => x.tools)))} | ${l.length ? f1(l.length / r.length) : '-'} |`);
};
const head = t => console.log(`\n### ${t}\n\n| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |\n|---|---|---|---|---|---|---|---|`);
head('Overall'); for (const [a, n] of ARMS) row(n, r => r.arm === a);
for (const kind of [...new Set(Object.values(qs).map(q => q.kind))]) { head(kind[0].toUpperCase() + kind.slice(1)); for (const [a, n] of ARMS) row(n, r => r.arm === a && qs[r.question].kind === kind); }
for (const q of Object.keys(qs)) { head(q); for (const [a, n] of ARMS) row(n, r => r.arm === a && r.question === q); }
console.log('\n### Matched pairs\n');
for (const [a, b] of [['blocked-nosource-symbolspan', 'blocked-source-symbolspan'], ['nofiles-nosource-symbolspan', 'blocked-source-symbolspan']]) {
  let n = 0, t = 0, s = 0, g = 0, e = 0;
  for (const r of runs.filter(r => r.arm === a)) { const o = runs.find(x => x.arm === b && x.question === r.question && x.run === r.run); if (!o) continue; n++; t += r.tok < o.tok; s += r.s < o.s; g += r.found > o.found; e += r.found === o.found; }
  if (n) console.log(`- ${a} against ${b}, ${n} pairs: fewer tokens in ${t}, faster in ${s}, more key facts in ${g}, equally many in ${e}`);
}
console.log('\n### Missed facts\n'); for (const r of runs) if (r.missed.length && r.arm !== 'blocked') console.log(`- ${r.question} ${r.arm} ${r.run}: ${r.missed.join(', ')}`);
