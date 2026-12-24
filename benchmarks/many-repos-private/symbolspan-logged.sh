#!/usr/bin/env bash
# Put on PATH as `symbolspan`. Runs only in the folders of the runs that have Symbolspan, and logs
# folder, exit code, seconds, output bytes and arguments of each call.
case "$PWD/" in "${BENCH_WORK:?folder of the runs}"/*-symbolspan/*) ;; *) echo "symbolspan: command not found" >&2; exit 127 ;; esac
: "${SYMBOLSPAN_JS:?.../dist/bin/codegraph.js}" "${BENCH_LOG:?file to log to}"
out=$(mktemp); s=$(date +%s.%N)
node "$SYMBOLSPAN_JS" "$@" >"$out" 2>"$out.err"; rc=$?
printf '%s\t%s\t%s\t%.2f\t%s\t%s\n' "$(date +%s)" "$PWD" "$rc" "$(echo "$(date +%s.%N)-$s"|bc)" "$(stat -c %s "$out")" "$(tr '\n\t' '  ' <<<"$*")" >> "$BENCH_LOG"
cat "$out"; [ $rc -ne 0 ] && cat "$out.err" >&2; rm -f "$out" "$out.err"; exit $rc
