# python3 make-spec.py <questions.txt> <folder with the repos of repos.txt> > spec.json
#
# questions.txt: "@name language indexed-folder", then "file | question | other right files" per line.
import json,os,sys
questions,repos=sys.argv[1:3]
spec=[]
for line in open(questions):
    if line[0]=='@':
        name,lang,root=line[1:].split()
        spec.append(dict(name=name,language=lang,dir=os.path.normpath(os.path.join(os.path.abspath(repos),name,root)),root=root,tasks=[])); continue
    p=[x.strip() for x in line.split(' | ')]; more=p[2].split(',') if len(p)>2 else []
    for f in [p[0]]+more: assert os.path.exists(spec[-1]['dir']+'/'+f),f
    spec[-1]['tasks'].append(dict(query=p[1],relevant=[p[0]],secondary=more,category='semantic'))
json.dump(spec,sys.stdout)
