#!/bin/bash
# closepair.sh ID1 ID2: score one workspace, then the other, so they never share a cache at the same time
for i in $1 $2; do c=$(awk -v i=$i '$1==i{print $2}' runs.tsv); a=$(awk -v i=$i '$1==i{print $3}' runs.tsv); R=/home/user/w/src/results/$c/wait/sonnet/$a/result.json
(cd src; PATH=/home/user/w/bin:$PATH python3 benchmark/harness/pull_images.py --task $c >/dev/null 2>&1); ./close.sh $i; until [ -e $R ] && grep -q evaluation_resolved $R; do sleep 5; done; done; echo "$1 $2 scored" >> prep.log
