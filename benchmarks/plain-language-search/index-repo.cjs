// node index-repo.cjs <folder>: index one repo locally.
const {CodeGraph}=require('../../dist/index.js');
(async()=>{const d=process.argv[2];const t=Date.now();
const cg=await CodeGraph.init(d,{index:true});const s=await cg.getStats();
console.log(JSON.stringify({d,ms:Date.now()-t,files:s.fileCount,nodes:s.nodeCount}));await cg.close?.();process.exit(0)})().catch(e=>{console.error(e);process.exit(1)})
