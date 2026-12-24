#!/usr/bin/env bash
# Collects the setup commands that were run one by one. Not run as a whole.
# Needs: a symbolspan checkout at fa7efab (current) and one with shorter-lookups.patch applied (short), both built,
# and YugabyteDB from the repo: YB_MASTER_MB=768 YB_TSERVER_MB=4096 scripts/ci/yugabyte-start.sh 2025.2.9.1-b3 1
set -euo pipefail
: "${BENCH_ROOT:?folder for the test projects}" "${SYMBOLSPAN_CURRENT_JS:?.../dist/bin/codegraph.js of the current version}"
S="node $SYMBOLSPAN_CURRENT_JS"; SRC="$BENCH_ROOT/.src"; mkdir -p "$SRC"
$S setup --backend yugabyte --endpoint postgresql://yugabyte@127.0.0.1:5433 </dev/null
while read -r gh tag sha; do
  n=$(basename "$gh"); [ -d "$SRC/$n" ] || git clone -q --depth 1 -b "$tag" "https://github.com/$gh" "$SRC/$n"
  [[ "$(git -C "$SRC/$n" rev-parse HEAD)" == "$sha"* ]] || { echo "$n: unexpected commit" >&2; exit 1; }
done <<'L'
django/django 5.2.9 c14b756
microsoft/vscode 1.106.0 ac4cbdf
kubernetes/kubernetes v1.34.2 8cc511e
apache/kafka 4.4.0 1156b275
rails/rails v8.1.4.1 3f290b75
tokio-rs/tokio tokio-1.55.0 5fb19a83
L
for a in plain current short; do mkdir -p "$BENCH_ROOT/$a"; for n in django vscode kubernetes; do cp -a "$SRC/$n" "$BENCH_ROOT/$a/$n"; done; done
for n in django tokio rails vscode kafka kubernetes; do (cd "$SRC/$n"; $S census --yes >/dev/null 2>&1 || true
  SPANNERCG_REGISTRY_REPO_ID="bench/$n" $S index --store-source --no-local-state -f </dev/null); done
for a in current short; do for n in django vscode kubernetes; do node -e 'const fs=require("fs");let c={};try{c=JSON.parse(fs.readFileSync(process.argv[2]))}catch{};fs.writeFileSync(process.argv[2],JSON.stringify({repoId:process.argv[1],...c},null,2)+"\n")' "bench/$n" "$BENCH_ROOT/$a/$n/spannercg.json"; done; done
for a in plain current short; do for q in kafka-flow kafka-implementers rails-flow rails-subclasses tokio-flow tokio-implementers; do mkdir -p "$BENCH_ROOT/$a/scratch/$q".{1,2,3}; done; done
echo "Now move $SRC somewhere the agents cannot find it."
