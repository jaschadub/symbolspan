# Run from the work folder, with Semble installed. Word search, the model, and mixes of both,
# one document per symbol (1) or per group of symbols (1500 characters).
import sys,json,sqlite3,re,os,time
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from collections import defaultdict
import numpy as np
from semble.types import Chunk
from semble.index.sparse_index import SparseIndex
from semble.index.sparse import enrich_for_sparse
from semble.index.dense import load_model,embed_chunks,SelectableBasicBackend
from vicinity.backends.basic import BasicArgs
from semble import SembleIndex
from semble.ranking import apply_query_boost,boost_multi_chunk_files,rerank_topk
from pathlib import Path
from score import T,half,UN,nd,m,spec
SK={'import','export','parameter','file'}
def split(s):
    s=re.sub(r'([a-z0-9])([A-Z])',r'\1 \2',s); s=re.sub(r'([A-Z]+)([A-Z][a-z])',r'\1 \2',s)
    return re.sub(r'[^A-Za-z0-9]+',' ',s)
STOP=set("a an and are as at be by do does for from has have how if in is it its not of on or the to was what when where which who why with that this can i".split())
def cards(d,maxc=1500):
    c=sqlite3.connect(d+'/.spannercg/spannercg.db'); by=defaultdict(list)
    for k,n,q,f,s,e,ds,sg in c.execute('select kind,name,qualified_name,file_path,start_line,end_line,docstring,signature from nodes order by file_path,start_line,rowid'):
        by[f]
        if k in SK: continue
        sg=(sg or '')[:300]
        by[f].append((f"{k} {n} {sg} {ds or ''}"[:1200],s,e))
    out=[]
    for f,L in by.items():
        cur=[];ln=0;
        for t in L+[None]:
            if t is None or (cur and ln+len(t[0])>maxc):
                out.append(Chunk('\n'.join(x[0] for x in cur),f,cur[0][1] if cur else 1,max((x[2] for x in cur),default=1)));cur=[];ln=0
            if t: cur.append(t);ln+=len(t[0])
    return out
class FTS:
    def __init__(s,ch):
        s.c=sqlite3.connect(':memory:');s.c.execute("create virtual table t using fts5(b,p,tokenize='porter unicode61')")
        s.c.executemany('insert into t(rowid,b,p) values(?,?,?)',[(i,split(x.content),split(x.file_path)) for i,x in enumerate(ch)])
    def q(s,q,k,wp=3.0):
        w=[x for x in split(q).lower().split() if x not in STOP] or split(q).lower().split()
        if not w: return []
        return [(i,-v) for i,v in s.c.execute(f'select rowid,bm25(t,1.0,{wp}) r from t where t match ? order by r limit ?',(' OR '.join(f'"{x}"' for x in w),k))]
def rrf(l): return {i:1/(60+r) for r,(i,_) in enumerate(l,1)}

def main():
    model,_=load_model(); res=defaultdict(list)
    n=lambda l:(lambda M:{i:v/M for i,v in l})(max((v for _,v in l),default=1) or 1)
    for o in spec:
        if o['language'] in UN: continue
        for mc in (1,1500):
            ch=cards(o['dir'],mc); fts=FTS(ch)
            E=embed_chunks(model,[Chunk(c.file_path+'\n'+c.content,c.file_path,0,0) for c in ch]); E/=np.linalg.norm(E,axis=1,keepdims=True)+1e-9
            for t in o['tasks']:
                q=t['query'];K=150 if mc==1 else 50
                b=fts.q(q,K);v=model.encode([q])[0];v/=np.linalg.norm(v)+1e-9;s=E@v;d=[(int(i),float(s[i])) for i in np.argsort(-s)[:K]]
                mix=lambda a,b,w:{i:(1-w)*a.get(i,0)+w*b.get(i,0) for i in {*a,*b}}
                R={'bm25':dict(b),'dense':dict(d),'rrf.5':mix(rrf(b),rrf(d),.5)}
                nb=n(b)
                for w in(.2,.35,.5): R[f'mix{w}']=mix(nb,n(d),w)
                # rescoring only: dense similarity for every bm25 candidate
                R['rescore']={i:nb[i]+.5*float(s[i]) for i in nb}
                for k,r in R.items():
                    cs={ch[i]:x for i,x in sorted(r.items()) if x>0}
                    boost_multi_chunk_files(cs);cs=apply_query_boost(cs,q,ch)
                    res[f'{mc} {k}'].append((o['name'],q,list(dict.fromkeys(c.file_path for c,_ in rerank_topk(cs,50)))[:10]))
    json.dump(res,open('out_abl4.json','w'))
    for k,L in res.items():
        z=[(half[r],T[(r,q)][1],nd(f,T[(r,q)][2])) for r,q,f in L]
        print(f"| {k:32}",*(f"{x:.3f}" for x in [m([a[2] for a in z])]+[m([a[2] for a in z if a[0]==h]) for h in('dev','test')]+[m([a[2] for a in z if a[1]==c]) for c in('architecture','semantic','symbol')]))
main()
