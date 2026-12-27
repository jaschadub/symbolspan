# python3 fit.py <features of Semble's questions.json> <features of the new questions.json>   (needs numpy, scikit-learn)
# Fits the weights in src/search/plain-language.ts, and scores them on repos left out of the fit.
import json,math,sys,warnings
import numpy as np
from sklearn.linear_model import LogisticRegression
warnings.filterwarnings('ignore')
TEXT=['text','chunk','chunkSum','head']
same=lambda a,b:a==b or a.endswith('/'+b) or b.endswith('/'+a)
D=[]
for new,fn in enumerate(sys.argv[1:3]):
    for r in json.load(open(fn)):
        if not r['right'] or not r['files']: continue
        names=[n for n in r['files'][0][1] if n!='namedPath']
        D.append(dict(repo=(new,r['repo']),new=new,right=r['right'],files=[f for f,_ in r['files']],
            X=np.array([[x[n] for n in names] for _,x in r['files']]),y=np.array([any(same(f,g) for g in r['right']) for f,_ in r['files']])))
def pairs(D,cols):
    # A right file against the 25 wrong ones that match best.
    X=[];W=[];hard=[names.index(n) for n in('symbolSum','text','chunk','stemCovered','typeName')]
    for d in D:
        wrong=np.where(~d['y'])[0];wrong=wrong[np.argsort(-d['X'][wrong][:,hard].sum(1))[:25]];right=np.where(d['y'])[0]
        for r in right:
            if len(wrong): X.append(d['X'][r][cols]-d['X'][wrong][:,cols]);W+=[1/len(wrong)/len(right)]*len(wrong)
    return np.concatenate(X),np.array(W)
def fit(D,cols):
    # Each set of questions counts the same.
    parts=[]
    for new in(0,1):
        part=[d for d in D if d['new']==new];X,W=pairs(part,cols);parts.append((X,W*300/len(part)))
    X=np.concatenate([p[0] for p in parts]);W=np.concatenate([p[1] for p in parts]);n=len(W)
    return LogisticRegression(C=1,fit_intercept=False,max_iter=500).fit(np.r_[X,-X],np.r_[np.ones(n),np.zeros(n)],sample_weight=np.r_[W,W]).coef_[0]
def score(d,cols,w):
    top=[d['files'][i] for i in np.argsort(-(d['X'][:,cols]@w),kind='stable')[:10]]
    at=[next((i for i,f in enumerate(top) if same(f,g)),None) for g in d['right']]
    dcg=sum(1/math.log2(i+2) for i in set(at)-{None})
    return dcg/sum(1/math.log2(i+2) for i in range(min(10,len(at)))),0 in at
for label,cols in(('without text',[i for i,n in enumerate(names) if n not in TEXT]),('with text',list(range(len(names))))):
    print(label,{names[c]:round(float(v),2) for c,v in zip(cols,fit(D,cols))})
    repos=sorted({d['repo'] for d in D});fold=dict(zip(repos,np.random.RandomState(0).permutation(len(repos))%6));out={0:[],1:[]}
    for k in range(6):
        w=fit([d for d in D if fold[d['repo']]!=k],cols)
        for d in D:
            if fold[d['repo']]==k: out[d['new']].append(score(d,cols,w))
    for new,s in out.items(): print('  repos left out,','new questions' if new else "Semble's questions",'score %.3f, first right %.3f'%tuple(np.mean(s,0)))
