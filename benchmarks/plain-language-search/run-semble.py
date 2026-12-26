# Run from the work folder, with Semble installed: python run-semble.py
import sys,json,time
from pathlib import Path
from semble import SembleIndex
spec=json.load(open('spec.json')); only=sys.argv[1].split(',') if len(sys.argv)>1 and sys.argv[1] else None
out={'official':[],'files':[]}
for o in spec:
    if only and o['name'] not in only: continue
    ix=SembleIndex.from_path(Path(o['dir']))
    for t in o['tasks']:
        t0=time.perf_counter(); r=ix.search(t['query'],top_k=10); ms=(time.perf_counter()-t0)*1000
        rel=lambda p: str(p).replace(o['dir']+'/','')
        out['official'].append(dict(repo=o['name'],q=t['query'],ms=ms,files=[rel(x.chunk.file_path) for x in r]))
        r=ix.search(t['query'],top_k=50)
        out['files'].append(dict(repo=o['name'],q=t['query'],ms=ms,files=list(dict.fromkeys(rel(x.chunk.file_path) for x in r))))
for k,v in out.items(): json.dump(v,open(f'out/semble-{k}.json','w'))
