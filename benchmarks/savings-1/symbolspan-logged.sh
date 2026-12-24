#!/usr/bin/env bash
# Runs symbolspan and logs folder, exit code, seconds, output bytes and arguments of each call.
out=$(mktemp); s=$(date +%s.%N)
node "${SYMBOLSPAN_JS:?}" "$@" >"$out"; rc=$?
printf '%s\t%s\t%s\t%.2f\t%s\t%s\n' "$(date +%s)" "$PWD" "$rc" "$(echo "$(date +%s.%N)-$s"|bc)" "$(stat -c %s "$out")" "$*" >> "${BENCH_LOG:-./symbolspan-calls.tsv}"
cat "$out"; rm -f "$out"; exit $rc
