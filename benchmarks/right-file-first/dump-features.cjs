// node dump-features.cjs <dist> <spec.json> <out.json>   -> what each candidate file is scored by
const fs=require('fs');const [,,dist,spec,out]=process.argv;
const {CodeGraph}=require(dist+'/index.js');
(async()=>{const res=[];
for(const o of JSON.parse(fs.readFileSync(spec))){if(['bash','zig','haskell','elixir'].includes(o.language))continue;
 const cg=await CodeGraph.open(o.dir);const index=cg.queries.plainLanguageIndex();
 for(const t of o.tasks){const right=[...t.relevant,...(t.secondary??[])].map(x=>x.path??x);const bodies=new Map();
  for(const p of index.candidateFiles(t.query,{}))try{bodies.set(p,fs.readFileSync(o.dir+'/'+p,'utf8'))}catch{}
  res.push({repo:o.name,q:t.query,right,files:index.explain(t.query,{},bodies).map(x=>[x.path,x.features])});}
 cg.close();}
fs.writeFileSync(out,JSON.stringify(res));process.exit(0)})().catch(e=>{console.error(e);process.exit(1)});
