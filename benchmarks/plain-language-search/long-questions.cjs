// node long-questions.cjs <repo name in ../savings-2/questions.json> <its indexed folder>
const fs=require('fs');const {CodeGraph}=require('../../dist/index.js');const {ToolHandler}=require('../../dist/mcp/tools.js');
(async()=>{const Q=JSON.parse(fs.readFileSync(__dirname+'/../savings-2/questions.json'));const repo=process.argv[2];
const cg=await CodeGraph.open(process.argv[3]);const h=new ToolHandler(cg);const rss=()=>Math.round(process.memoryUsage().rss/1e6);
const m0=rss();let t=performance.now();await cg.searchNodes('warm up words here',{limit:1});const first=Math.round(performance.now()-t);const m1=rss();
for(const [k,q] of Object.entries(Q)){if(q.repo!==repo)continue;t=performance.now();await cg.searchNodes(q.question,{limit:10});const s=performance.now()-t;t=performance.now();
const r=(await h.execute('spannercg_explore',{query:q.question})).content[0].text;const e=performance.now()-t;
const f=Object.entries(q.facts);const hit=f.filter(([,re])=>new RegExp(re).test(r)).length;
console.log([process.env.TAG,k,`${hit}/${f.length}`,`search ${s.toFixed(0)}ms explore ${e.toFixed(0)}ms chars ${r.length}`,`first ${first}ms rss ${m0}->${m1}MB`].join(' | '));}
process.exit(0)})()
