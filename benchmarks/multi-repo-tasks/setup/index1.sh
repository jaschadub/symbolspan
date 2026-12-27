#!/bin/bash
# index1.sh CASE: publish every repo of the case at its base commit as wide/<case-number>/<repo>
c=$1; cd /home/user/w; export SPANNERCG_POSTGRES_PASSWORD=bench SPANNERCG_REGISTRY_DATABASE=cat_${c:0:40}
python3 - $c <<'P' > idx/$c.list
import yaml,sys
for n,s in yaml.safe_load(open(f'/home/user/w/sel/{sys.argv[1]}/repos.yaml'))['repos'].items(): print(s['local_path'].split('/',1)[1],s['base_commit'])
P
while read p sha; do
  id="$p@${sha:0:8}"; grep -qxF "$id" idx/done.txt 2>/dev/null && continue
  d=/home/user/w/idx/tree/$p-${sha:0:8}; mkdir -p $d; git -C srcs/$p archive $sha | tar x -C $d
  (cd $d; git init -q; git add -A >/dev/null 2>&1; git -c user.name=b -c user.email=b@example.com commit -qm base; /home/user/w/npm/bin/symbolspan census --yes >/dev/null 2>&1
   s=$(date +%s); SPANNERCG_REGISTRY_REPO_ID="$id" timeout 2400 /home/user/w/npm/bin/symbolspan index --store-source --no-local-state -f </dev/null > /home/user/w/idx/$(echo $id|tr / _).log 2>&1; rc=$?
   echo -e "$id\trc=$rc\t$(( $(date +%s)-s ))s" >> /home/user/w/idx/index.tsv; [ $rc = 0 ] && echo "$id" >> /home/user/w/idx/done.txt; cp spannercg.json /home/user/w/idx/$(echo $id|tr / _).json 2>/dev/null)
  rm -rf $d
done < idx/$c.list
