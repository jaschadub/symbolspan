// node analyze.mjs [data-dir]  -> grades every saved answer and prints the summary tables.
import fs from 'node:fs';
const dir = process.argv[2] ?? import.meta.dirname;
const qs = JSON.parse(fs.readFileSync(new URL('./questions.json', import.meta.url)));
const answers = JSON.parse(fs.readFileSync(`${dir}/answers.json`));
const ARMS = ['plain', 'current', 'short'];
const calls = fs.readFileSync(`${dir}/symbolspan-calls.tsv`, 'utf8').trim().split('\n').map(l => l.split('\t'))
  .map(c => ({ arm: c[1].includes('/current/') ? 'current' : 'short', remote: c[1].includes('/scratch/'), s: +c[3], bytes: +c[4] }));
const runs = fs.readFileSync(`${dir}/runs.csv`, 'utf8').trim().split('\n').slice(1).map(l => {
  const [question, arm, run, tok, tools, ms] = l.split(',');
  const text = answers[`${question}.${arm}.${run}`];
  const facts = Object.entries(qs[question].facts);
  const missed = facts.filter(([, re]) => !new RegExp(re).test(text)).map(([n]) => n);
  return { question, arm, run: +run, tok: +tok, tools: +tools, s: ms / 1000, found: facts.length - missed.length, of: facts.length, missed, remote: !!qs[question].remote };
});
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const median = a => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const k = x => (x / 1000).toFixed(1) + 'k', f1 = x => x.toFixed(1);
const pct = (a, b) => { const p = (a / b - 1) * 100; return (p > 0 ? '+' : '') + p.toFixed(0) + '%'; };
const table = (title, groups) => {
  console.log(`\n### ${title}\n\n| | Tokens: without | current | short | short vs without | short vs current | Seconds (median): without | current | short | Tool calls | Key facts |\n|---|---|---|---|---|---|---|---|---|---|---|`);
  for (const [name, sel] of groups) {
    const g = Object.fromEntries(ARMS.map(a => [a, runs.filter(r => r.arm === a && sel(r))]));
    if (!g.plain.length) continue;
    const col = (a, f) => g[a].map(r => r[f]), sum = (a, f) => col(a, f).reduce((x, y) => x + y, 0);
    const span = a => `${k(mean(col(a, 'tok')))} (${k(Math.min(...col(a, 'tok')))}-${k(Math.max(...col(a, 'tok')))})`;
    console.log(`| ${name} | ${ARMS.map(span).join(' | ')} | ${pct(mean(col('short', 'tok')), mean(col('plain', 'tok')))} | ${pct(mean(col('short', 'tok')), mean(col('current', 'tok')))} | ${ARMS.map(a => f1(median(col(a, 's')))).join(' | ')} | ${ARMS.map(a => f1(mean(col(a, 'tools')))).join(' / ')} | ${ARMS.map(a => `${sum(a, 'found')}/${sum(a, 'of')}`).join(', ')} |`);
  }
};
table('Overall', [['Cloned projects', r => !r.remote], ['Projects not cloned', r => r.remote]]);
table('Cloned projects, by kind of question', ['flow', 'find all', 'no code names'].map(kd => [kd, r => qs[r.question].kind === kd]));
table('By question', Object.keys(qs).map(q => [q, r => r.question === q]));
console.log('\n### Matched triples\n');
for (const remote of [false, true]) for (const [a, b] of [['short', 'plain'], ['short', 'current'], ['current', 'plain']]) {
  let t = 0, s = 0, n = 0;
  for (const r of runs.filter(r => r.arm === a && r.remote === remote)) { const o = runs.find(x => x.arm === b && x.question === r.question && x.run === r.run); if (!o) continue; n++; t += r.tok < o.tok; s += r.s < o.s; }
  if (n) console.log(`- ${remote ? 'not cloned' : 'cloned'}: ${a} used fewer tokens than ${b} in ${t} of ${n}, was faster in ${s} of ${n}`);
}
console.log('\n### Seconds, mean (median, longest)\n');
for (const remote of [false, true]) for (const a of ARMS) { const s = runs.filter(r => r.arm === a && r.remote === remote).map(r => r.s); if (s.length) console.log(`- ${remote ? 'not cloned' : 'cloned'}, ${a}: ${f1(mean(s))} (${f1(median(s))}, ${f1(Math.max(...s))})`); }
console.log('\n### Lookups\n');
for (const remote of [false, true]) for (const a of ['current', 'short']) { const c = calls.filter(c => c.arm === a && c.remote === remote); if (c.length) console.log(`- ${remote ? 'not cloned' : 'cloned'}, ${a}: ${c.length} lookups, ${(mean(c.map(x => x.bytes)) / 1000).toFixed(1)} KB each, ${f1(mean(c.map(x => x.s)))} s each (median ${f1(median(c.map(x => x.s)))})`); }
console.log('\n### Missed facts\n'); for (const r of runs) if (r.missed.length) console.log(`- ${r.question} ${r.arm} ${r.run}: ${r.missed.join(', ')}`);
