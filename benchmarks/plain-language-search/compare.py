# Run from the work folder. Differences with a 95% bootstrap interval over repos.
from score import *; import random
random.seed(0)
def tab(fn): return {(r[0],r[1]):nd(r[2],T[(r[0],r[1])][2]) for r in load(fn) if T[(r[0],r[1])][0] not in UN}
def cmp(a,b):
    x,y=tab(a),tab(b);R={}
    for k in x: R.setdefault(k[0],[]).append(y[k]-x[k])
    n=list(R); ds=[]
    for _ in range(4000):
        s=[d for r in random.choices(n,k=len(n)) for d in R[r]]; ds.append(m(s))
    ds.sort(); up=sum(m(v)>0 for v in R.values())
    print(a,'->',b,f"{m([d for v in R.values() for d in v]):+.3f} [{ds[100]:+.3f},{ds[3899]:+.3f}] better in {up}/{len(n)} repos")
P='out/'
cmp(P+'base-search.json',P+'plain-search.json');cmp(P+'base-explore.json',P+'plain-explore.json');cmp(P+'plain-search.json',P+'model-search.json');cmp(P+'plain-explore.json',P+'model-explore.json');cmp(P+'plain-search.json',P+'semble-files.json');cmp(P+'model-search.json',P+'semble-files.json')
