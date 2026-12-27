#!/bin/bash
# check1.sh CASE: does the official solution pass and the untouched code fail here?
c=$1; cd /home/user/w/src
export ECOSYNC_CACHE_ROOT=/home/user/w/cache/$c BENCH_DOCKER=/home/user/w/bin/docker PATH=/home/user/w/bin:$PATH ECOSYNC_SOURCE_REPOS_ROOT=/home/user/w/srcs
s=$(date +%s)
mkdir -p /home/user/w/sh/$c; ln -sfn /home/user/w/src/benchmark/tasks/$c /home/user/w/sh/$c/$c; ln -sfn /home/user/w/src/benchmark/tasks/$c /home/user/w/sel/$c
python3 scripts/fetch_sources.py --tasks-dir /home/user/w/sh/$c --output-dir /home/user/w/srcs > /home/user/w/logs/fetch-$c.log 2>&1
timeout 5400 python3 benchmark/harness/run_user_flow.py --mode check --task $c --run-id chk --workspace-scope ecosystem --force > /home/user/w/logs/check-$c.log 2>&1; rc=$?
echo -e "$c\trc=$rc\t$(( $(date +%s)-s ))s\t$(python3 - $c <<'P'
import json,sys,glob
o=[]
for w in ('gold','noop'):
    for f in glob.glob(f'/home/user/w/src/results/{sys.argv[1]}/_checks/chk/controls/{w}*/result.json'):
        d=json.load(open(f)); o.append(w+':'+str({k:v for k,v in d.items() if k in('resolved','case_resolved','task_resolved','success')}))
print(' '.join(o))
P
)" >> /home/user/w/checks.tsv
if true; then rm -rf /root/.cache/wideswe/evaluator-node-modules/"${c:?}"; /home/user/w/rmimg.sh $c; docker run --rm -v /home/user/w/cache:/x postgres:18 rm -rf /x/"${c:?}"; fi
