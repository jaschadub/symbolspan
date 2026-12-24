// node analyze.mjs [data-dir]  -> grades every saved answer and prints the summary tables.
import fs from 'node:fs';
const dir = process.argv[2] ?? import.meta.dirname;
const qs = JSON.parse(fs.readFileSync(new URL('./questions.json', import.meta.url)));
const answers = JSON.parse(fs.readFileSync(`${dir}/answers.json`));
const lines = fs.readFileSync(`${dir}/runs.csv`, 'utf8').trim().split('\n');
const tokenLabel = lines[0].includes('total_tokens') ? 'Total tokens' : 'Context tokens';
const runs = lines.slice(1).map(l => {
  const [question, arm, run, tok, tools, ms] = l.split(',');
  const text = answers[`${question}.${arm}.${run}`];
  const facts = Object.entries(qs[question].facts);
  const missed = facts.filter(([, re]) => !new RegExp(re).test(text)).map(([n]) => n);
  return { question, arm, run: +run, tok: +tok, tools: +tools, s: ms / 1000, found: facts.length - missed.length, of: facts.length, missed };
});
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const span = (a, f) => `${f(mean(a))} (${f(Math.min(...a))}-${f(Math.max(...a))})`;
const k = x => (x / 1000).toFixed(1) + 'k', sec = x => x.toFixed(1), n1 = x => x.toFixed(1);
const pct = (w, o) => { const p = (w / o - 1) * 100; return (p > 0 ? '+' : '') + p.toFixed(0) + '%'; };
const table = (title, groups) => {
  console.log(`\n${title}\n| | ${tokenLabel} with | without | change | Seconds with | without | change | Tool calls with / without | Key facts with | without |\n|---|---|---|---|---|---|---|---|---|---|`);
  for (const [name, sel] of groups) {
    const w = runs.filter(r => r.arm === 'with' && sel(r)), o = runs.filter(r => r.arm === 'without' && sel(r));
    const g = (a, f) => a.map(r => r[f]), sum = (a, f) => g(a, f).reduce((x, y) => x + y, 0);
    console.log(`| ${name} (${w.length}+${o.length}) | ${span(g(w, 'tok'), k)} | ${span(g(o, 'tok'), k)} | ${pct(mean(g(w, 'tok')), mean(g(o, 'tok')))} | ${span(g(w, 's'), sec)} | ${span(g(o, 's'), sec)} | ${pct(mean(g(w, 's')), mean(g(o, 's')))} | ${n1(mean(g(w, 'tools')))} / ${n1(mean(g(o, 'tools')))} | ${sum(w, 'found')}/${sum(w, 'of')} | ${sum(o, 'found')}/${sum(o, 'of')} |`);
  }
};
table('By question: mean (lowest-highest)', Object.keys(qs).filter(q => runs.some(r => r.question === q)).map(q => [q, r => r.question === q]));
table('By kind', [...new Set(Object.values(qs).map(q => q.kind))].map(kd => [kd, r => qs[r.question].kind === kd]));
table('All', [['all', () => true]]);
let tw = 0, sw = 0, n = 0;
for (const r of runs.filter(r => r.arm === 'with')) { const o = runs.find(x => x.arm === 'without' && x.question === r.question && x.run === r.run); if (!o) continue; n++; tw += r.tok < o.tok; sw += r.s < o.s; }
console.log(`\nPairs where Symbolspan used less context: ${tw} of ${n}. Pairs where it was faster: ${sw} of ${n}.`);
console.log('\nMissed facts:'); for (const r of runs) if (r.missed.length) console.log(`  ${r.question} ${r.arm} ${r.run}: ${r.missed.join(', ')}`);
