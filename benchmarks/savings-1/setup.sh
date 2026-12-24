#!/usr/bin/env bash
# Clones the three projects at exact commits, twice: plain/ (without) and repos/ (with), and indexes repos/.
# Needs: Node 22.16+, git, bc, a running YugabyteDB, and SYMBOLSPAN_JS = path to Symbolspan's dist/bin/codegraph.js
#   BENCH_ROOT=~/bench SYMBOLSPAN_JS=~/symbolspan/dist/bin/codegraph.js ENDPOINT=postgresql://yugabyte@127.0.0.1:5433 ./setup.sh
set -euo pipefail
: "${BENCH_ROOT:?}" "${SYMBOLSPAN_JS:?}" "${ENDPOINT:=postgresql://yugabyte@127.0.0.1:5433}"
sym() { node "$SYMBOLSPAN_JS" "$@"; }
mkdir -p "$BENCH_ROOT/plain" "$BENCH_ROOT/repos"
sym setup --backend yugabyte --endpoint "$ENDPOINT"
while read -r url tag commit; do
  name=$(basename "$url")
  GIT_LFS_SKIP_SMUDGE=1 git clone -q --depth 1 -b "$tag" "$url" "$BENCH_ROOT/plain/$name"
  [ "$(git -C "$BENCH_ROOT/plain/$name" rev-parse HEAD)" = "$commit" ] || { echo "$name: unexpected commit" >&2; exit 1; }
  cp -a "$BENCH_ROOT/plain/$name" "$BENCH_ROOT/repos/$name"
  cd "$BENCH_ROOT/repos/$name"
  sym census --yes
  SPANNERCG_REGISTRY_REPO_ID="bench/$name" sym index --store-source --no-local-state -f </dev/null
  node -e 'const fs=require("fs"),c=JSON.parse(fs.readFileSync("spannercg.json"));fs.writeFileSync("spannercg.json",JSON.stringify({repoId:process.argv[1],...c},null,2)+"\n")' "bench/$name"
done <<'R'
https://github.com/django/django 5.2.9 c14b756185c88f7f2eb745ff061f3c221fea9de7
https://github.com/microsoft/vscode 1.106.0 ac4cbdf48759c7d8c3eb91ffe6bb04316e263c57
https://github.com/kubernetes/kubernetes v1.34.2 8cc511e399b929453cd98ae65b419c3cc227ec79
R
