#!/usr/bin/env bash
# Use of this source code is governed by an MIT-style
# license that can be found in the LICENSE file or at
# https://opensource.org/licenses/MIT.

# Check the Docker image the way docs/docker.md uses it.
#
#   scripts/ci/docker-smoke.sh <image>
#
# Loads every grammar (the Dockerfile leaves some files out), then publishes a
# small repo with compose.yaml and syncs a change as a CI job does.

set -euo pipefail

IMAGE="${1:?Usage: scripts/ci/docker-smoke.sh <image>}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
export COMPOSE_PROJECT_NAME="symbolspan-smoke-$$"
export YUGABYTE_PORT="${YUGABYTE_PORT:-0}" # 0: any free port
export SYMBOLSPAN_VERSION=smoke SYMBOLSPAN_REPO="$WORK/repo"
SYMBOLSPAN_USER="$(id -u):$(id -g)"
export SYMBOLSPAN_USER

compose() { docker compose --progress quiet -f "$ROOT/compose.yaml" "$@"; }
cleanup() {
  local status=$?
  if [ "$status" != 0 ]; then compose logs --tail 50 yugabyte || true; fi
  compose down --volumes >/dev/null 2>&1 || true
  docker rmi "ghcr.io/jaschadub/symbolspan:$SYMBOLSPAN_VERSION" >/dev/null 2>&1 || true
  rm -rf "$WORK"
  exit "$status"
}
trap cleanup EXIT

expect() { # text, output
  if ! grep -qF -- "$1" <<<"$2"; then
    printf 'ERROR: expected "%s" in:\n%s\n' "$1" "$2" >&2
    exit 1
  fi
}

echo "== Version"
expect "$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$ROOT/package.json")" "$(docker run --rm "$IMAGE" --version)"

echo "== Every grammar loads"
docker run --rm --entrypoint node "$IMAGE" -e '
  const g = require("/app/dist/extraction/grammars.js");
  g.loadAllGrammars().then(() => {
    const errors = g.getUnavailableGrammarErrors();
    console.log(`${g.getSupportedLanguages().length} languages`);
    if (Object.keys(errors).length) { console.error(errors); process.exit(1); }
  });'

echo "== Publish a repo with compose.yaml"
docker tag "$IMAGE" "ghcr.io/jaschadub/symbolspan:$SYMBOLSPAN_VERSION"
mkdir "$SYMBOLSPAN_REPO"
cd "$SYMBOLSPAN_REPO"
git init -q
git config user.name smoke
git config user.email smoke@example.com
echo '{ "repoId": "acme/smoke" }' > symbolspan.json
echo 'export function firstName() { return 1; }' > a.ts
echo 'import { firstName } from "./a"; export const total = firstName();' > b.ts
git add . && git commit -qm first
compose run --rm -T symbolspan index --no-local-state --store-source
expect 'acme/smoke' "$(compose run --rm -T symbolspan repos)"

echo "== Sync a change as a CI job: no local state, nothing writable but /tmp"
echo 'export function secondName() { return 2; }' >> a.ts
git commit -qam second
docker run --rm --read-only --tmpfs /tmp --network "${COMPOSE_PROJECT_NAME}_default" \
  -v "$PWD:/repo:ro" \
  -e SYMBOLSPAN_SPANNER_BACKEND=yugabyte \
  -e SYMBOLSPAN_SPANNER_ENDPOINT='postgresql://yugabyte@yugabyte:5433?sslmode=disable' \
  "$IMAGE" sync --no-local-state --store-source
expect 'a.ts' "$(compose run --rm -T symbolspan uses secondName)"
expect 'b.ts' "$(compose run --rm -T symbolspan uses firstName)"

if [ -n "$(git status --porcelain)" ]; then
  echo "ERROR: the runs changed the checkout:" >&2
  git status --short >&2
  exit 1
fi
echo "The image works."
