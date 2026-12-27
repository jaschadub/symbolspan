#!/bin/bash
# start1.sh CASE ARM: prepares the benchmark's own sandbox and waits for the agent; scores when .ecosyncbench/done appears
c=$1; arm=$2; cd /home/user/w/src
export ECOSYNC_CACHE_ROOT=/home/user/w/cache/$c BENCH_DOCKER=/home/user/w/bin/docker PATH=/home/user/w/bin:$PATH ECOSYNC_SOURCE_REPOS_ROOT=/home/user/w/srcs
exec python3 benchmark/harness/run_user_flow.py --mode evaluate --skip-controls --task $c --run-id $arm --workspace-scope ecosystem --agent-config /home/user/w/agents.yaml --agent-profile wait --keep-workspaces always --workspace-root /home/user/runs --force > /home/user/w/logs/run-$c.$arm.log 2>&1
