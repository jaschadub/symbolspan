#!/bin/bash
# open.sh CASE ARM ID: after start1.sh is up, gives the agent a folder with ws/, sandbox and (one arm) symbolspan
c=$1; arm=$2; id=$3; b=/home/user/bench/$id; mkdir -p $b
W=$(ls -d /home/user/runs/$c/$arm-*/agent_workspace); ln -sfn $W $b/ws
N=$(/usr/bin/docker ps --format '{{.Names}}' | grep -- "-wait-sonnet-${arm:0:5}" | grep "${c:0:30}" | grep -vE -- "-(postgres|mongodb)$")
[ $(echo "$N" | wc -w) = 1 ] || { echo "container? $N"; exit 1; }
cat > $b/sandbox <<X
#!/bin/bash
# usage: sandbox <repo path below ws, e.g. repos/org/name> '<command>'
d=\$1; shift; echo "\$(date +%s) $id \$d \$*" >> $b/sandbox.log; timeout -k 5 1500 /usr/bin/docker exec -w /workspace/\$d $N bash -lc "cd /workspace/\$d && \$*"; r=\$?; echo "\$(date +%s) $id exit \$r" >> $b/sandbox.log; exit \$r
X
chmod +x $b/sandbox
if [ $arm = symbolspan ]; then
 while read p sha; do r=$W/repos/$p; [ -d $r ] || { echo "no $r"; continue; }
  grep -qxF "$p@${sha:0:8}" /home/user/w/idx/done.txt || { echo "not indexed: $p"; continue; }
  [ -e $r/spannercg.json ] || echo "{\"repoId\":\"$p@${sha:0:8}\"}" > $r/spannercg.json; printf 'spannercg.json\n.spannercg/\n' >> $r/.git/info/exclude; done < /home/user/w/idx/$c.list
 cat > $b/symbolspan <<X
#!/bin/bash
o=\$(mktemp); s=\$(date +%s.%N); NODE_NO_WARNINGS=1 SPANNERCG_REGISTRY_DATABASE=cat_${c:0:40} SPANNERCG_POSTGRES_PASSWORD=bench /home/user/w/npm/bin/symbolspan "\$@" > \$o 2>\$o.e </dev/null; r=\$?
printf '%s\t%s\t%s\t%.2f\t%s\t%s\n' $id "\$PWD" \$r "\$(echo "\$(date +%s.%N)-\$s"|bc)" "\$(stat -c %s \$o)" "\$*" >> /home/user/w/calls.tsv
cat \$o; [ \$r -ne 0 ] && cat \$o.e >&2; rm -f \$o \$o.e; exit \$r
X
 chmod +x $b/symbolspan; fi

# audit: reset read times on the solution files, so a read by an agent shows
find -L /home/user/w/src/benchmark/tasks/$c/gold /home/user/w/src/benchmark/tasks/$c/hidden -type f -exec touch -a -d 2001-01-01 {} +
