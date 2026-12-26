// Run from the work folder that holds spec.json.
// usage: node run.cjs <dist> <out> <mode> [repos,...]   -> per-query ranked files
const [,,dist,out,mode,only]=process.argv;const fs=require('fs');
const {CodeGraph}=require(dist+'/index.js');const {ToolHandler}=require(dist+'/mcp/tools.js');
(async()=>{const spec=JSON.parse(fs.readFileSync('spec.json'));const res=[];
for(const o of spec){ if(only&&!only.split(',').includes(o.name))continue;
 const cg=await CodeGraph.open(o.dir);const files=(await cg.getFiles()).map(f=>f.path);
 const h=new ToolHandler(cg);
 for(const t of o.tasks){let ranked=[];const t0=performance.now();let ms;
  if(mode==='search'){const r=await cg.searchNodes(t.query,{limit:50});ms=performance.now()-t0;ranked=[...new Set(r.map(x=>x.node.filePath))];}
  else{const r=await h.execute('spannercg_explore',{query:t.query});ms=performance.now()-t0;const s=r.content[0].text;
   // files whose code is shown, in order, then files only mentioned
   const shown=[...s.matchAll(/^\*\*`([^`]+)`\*\*/gm)].map(m=>m[1]).filter(f=>files.includes(f));
   const pos=files.map(f=>[f,s.indexOf(f)]).filter(x=>x[1]>=0).sort((a,b)=>a[1]-b[1]).map(x=>x[0]);
   ranked=[...new Set([...shown,...pos])];ranked.chars=s.length;}
  res.push({repo:o.name,q:t.query,ms,files:ranked.slice(0,20),chars:ranked.chars});}
 cg.destroy?.();}
fs.writeFileSync(out,JSON.stringify(res));process.exit(0)})().catch(e=>{console.error(e);process.exit(1)});
