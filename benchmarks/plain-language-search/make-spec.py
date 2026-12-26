# python3 make-spec.py <Semble checkout> <folder with the test repos> > spec.json
import json,os,sys
semble,repos=sys.argv[1:3]
out=[]
for r in json.load(open(semble+'/benchmarks/repos.json')):
    root=r.get('benchmark_root') or ''
    tasks=json.load(open(f"{semble}/benchmarks/annotations/{r['name']}.json"))
    out.append(dict(name=r['name'],language=r['language'],dir=os.path.join(os.path.abspath(repos),r['name'],root).rstrip('/'),root=root,tasks=tasks))
json.dump(out,sys.stdout)
