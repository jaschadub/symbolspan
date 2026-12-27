# Selection rule, fixed 2026-12-27 before any agent run:
# order all 120 tasks by sha256(case_id); walk down; take the first task of each ecosystem
# until there are 10 bug fixes and 10 features; a task whose official solution does not pass,
# or whose untouched code does pass, on this machine is skipped and the walk goes on.
import csv,hashlib,sys
bad=set(open('/home/user/w/bad.txt').read().split()) if __import__('os').path.exists('/home/user/w/bad.txt') else set()
rows=list(csv.DictReader(open('/home/user/w/src/release120.tsv'),delimiter='\t'))
rows.sort(key=lambda r:hashlib.sha256(r['case_id'].encode()).hexdigest())
seen=set();n={'bugfix':0,'feature':0}
for r in rows:
    if r['case_id'] in bad or r['ecosystem'] in seen or n[r['category']]>=10: continue
    seen.add(r['ecosystem']);n[r['category']]+=1;print(r['case_id'])
