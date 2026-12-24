#!/usr/bin/env bash
# Use of this source code is governed by an MIT-style
# license that can be found in the LICENSE file or at
# https://opensource.org/licenses/MIT.

# Start a YugabyteDB cluster in Docker and wait until every node serves YSQL.
#
#   scripts/ci/yugabyte-start.sh <image-tag> [nodes]
#
# Node i listens on 127.0.0.1:$((5432 + i)). With 3 nodes, each is its own zone
# and data is replicated 3 times, so any one node may be stopped.
#
# Memory per node is kept small for CI. Each repo costs about 2 MB of master
# memory, and 1 GB of tablet server memory allows about 146 repos, so for
# hundreds of repos raise YB_MASTER_MB (512) and YB_TSERVER_MB (2048).

set -euo pipefail

TAG="${1:?Usage: scripts/ci/yugabyte-start.sh <image-tag> [nodes]}"
NODES="${2:-1}"
if [ "$NODES" != 1 ] && [ "$NODES" != 3 ]; then
  echo "ERROR: nodes must be 1 or 3 (got $NODES)." >&2
  exit 1
fi

ysql() { # node, sql
  docker exec "spannercg-yb$1" bin/ysqlsh -h "spannercg-yb$1" -Atc "$2" 2>/dev/null
}

wait_for() { # description, command...
  local what="$1" i
  shift
  for i in $(seq 90); do
    if "$@"; then return 0; fi
    sleep 2
  done
  echo "ERROR: timed out waiting for $what" >&2
  docker ps -a >&2
  exit 1
}

serving() { [ "$(ysql "$1" 'SELECT 1')" = 1 ]; }
joined() { [ "$(ysql 1 'SELECT count(*) FROM yb_servers()')" = "$NODES" ]; }

docker network create spannercg-yb >/dev/null
for i in $(seq "$NODES"); do
  # The default is a large share of the machine for every node.
  # callhome: its usage report opens a connection per database and keeps it.
  args=(--callhome=false
        --tserver_flags=yb_enable_read_committed_isolation=true,memory_limit_hard_bytes=$(( ${YB_TSERVER_MB:-2048} << 20 ))
        --master_flags=memory_limit_hard_bytes=$(( ${YB_MASTER_MB:-512} << 20 )))
  if [ "$NODES" = 3 ]; then args+=(--cloud_location="ci.local.zone$i" --fault_tolerance=zone); fi
  if [ "$i" -gt 1 ]; then args+=(--join=spannercg-yb1); fi
  docker run -d --name "spannercg-yb$i" --hostname "spannercg-yb$i" --network spannercg-yb \
    -p "127.0.0.1:$((5432 + i)):5433" "yugabytedb/yugabyte:${TAG}" \
    bin/yugabyted start --background=false "${args[@]}" >/dev/null
  wait_for "node $i" serving "$i"
done
wait_for "$NODES node(s) to join" joined

if [ "$NODES" = 3 ]; then
  wait_for "3x replication" docker exec spannercg-yb1 bin/yugabyted configure data_placement --fault_tolerance=zone
fi
echo "YugabyteDB ${TAG} is serving on ${NODES} node(s)."
