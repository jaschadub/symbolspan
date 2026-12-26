# Run from the work folder: python3 score.py out/*.json
import json,math,sys
spec=json.load(open('spec.json'));UN={'bash','zig','haskell','elixir'}
# held-out split: alternate repos within each language
half={};c={}
for o in sorted(spec,key=lambda o:(o['language'],o['name'])):
    c[o['language']]=c.get(o['language'],0)+1; half[o['name']]='dev' if c[o['language']]%2 else 'test'
T={}
for o in spec:
    for t in o['tasks']:
        g=[x if isinstance(x,str) else x['path'] for x in t['relevant']+t.get('secondary',[])]
        T.setdefault((o['name'],t['query']),(o['language'],t.get('category'),g,[x if isinstance(x,str) else x['path'] for x in t['relevant']]))
def pm(a,b): return a==b or a.endswith('/'+b) or b.endswith('/'+a)
def nd(files,g):
    rk=[next((i for i,f in enumerate(files[:10]) if pm(f,x)),None) for x in g]
    rel=[0]*10
    for r in rk:
        if r is not None: rel[r]=1
    ideal=sum(1/math.log2(i+2) for i in range(min(10,len(g))))
    return sum(v/math.log2(i+2) for i,v in enumerate(rel))/ideal
m=lambda l: sum(l)/len(l) if l else float('nan')
def load(fn): 
    R=json.load(open(fn)); return [(r['repo'],r['q'],r['files'],r) for r in R]
if __name__=='__main__':
  print(f"{'file':28}{'all63':>7}{'supp':>7}{'dev':>7}{'test':>7}{'arch':>7}{'sem':>7}{'sym':>7}{'hit1':>7}{'hit5':>7}{'empty':>6}{'ms':>7}")
  for fn in sys.argv[1:]:
    a=[]
    for repo,q,f,r in load(fn):
        lang,cat,g,prim=T[(repo,q)]
        if not g: continue
        a.append((lang not in UN,half[repo],cat,nd(f,g),any(pm(x,p) for x in f[:1] for p in g),any(pm(x,p) for x in f[:5] for p in g),not f,r.get('ms') or 0))
    s=[x for x in a if x[0]]
    v=[m([x[3] for x in a]),m([x[3] for x in s])]+[m([x[3] for x in s if x[1]==h]) for h in('dev','test')]+[m([x[3] for x in s if x[2]==k]) for k in('architecture','semantic','symbol')]+[m([x[4] for x in s]),m([x[5] for x in s])]
    ms=sorted(x[7] for x in s)
    print(f"{fn.split('/')[-1]:28}"+''.join(f'{x:7.3f}' for x in v)+f"{sum(x[6] for x in s):6d}{ms[len(ms)//2]:7.1f}  n={len(s)}")
