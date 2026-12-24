#!/usr/bin/env bash
# Runs the Symbolspan version that belongs to the current folder (current/ or short/) and logs
# folder, exit code, seconds, output bytes and arguments of each call.
: "${SYMBOLSPAN_CURRENT_JS:?}" "${SYMBOLSPAN_SHORT_JS:?}"
case "$PWD" in */bench/current/*) js=$SYMBOLSPAN_CURRENT_JS ;; */bench/short/*) js=$SYMBOLSPAN_SHORT_JS ;; *) echo "symbolspan: run this in the folder you were given" >&2; exit 2 ;; esac
out=$(mktemp); s=$(date +%s.%N)
node "$js" "$@" >"$out" 2>"$out.err"; rc=$?
printf '%s\t%s\t%s\t%.2f\t%s\t%s\n' "$(date +%s)" "$PWD" "$rc" "$(echo "$(date +%s.%N)-$s"|bc)" "$(stat -c %s "$out")" "$*" >> "${BENCH_LOG:-./symbolspan-calls.tsv}"
cat "$out"; [ $rc -ne 0 ] && cat "$out.err" >&2; rm -f "$out" "$out.err"; exit $rc
