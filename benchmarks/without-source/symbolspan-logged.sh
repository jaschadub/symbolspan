#!/usr/bin/env bash
# On PATH as `symbolspan`. Runs only in the folders of the runs that have Symbolspan, against the index with or without
# source that the folder name asks for. Logs each call and keeps its full output for the leak check.
case "$PWD/" in
  "${BENCH_WORK:?folder named bench}"/*-nosource-symbolspan/*) export XDG_CONFIG_HOME="${BENCH_CFG:?folder with cfg-src and cfg-ns}/cfg-ns" ;;
  "${BENCH_WORK:?folder named bench}"/*-symbolspan/*) export XDG_CONFIG_HOME="${BENCH_CFG:?folder with cfg-src and cfg-ns}/cfg-src" ;;
  *) echo "symbolspan: command not found" >&2; exit 127 ;;
esac
: "${SYMBOLSPAN_JS:?path of dist/bin/codegraph.js}" "${BENCH_LOG:?file for the log}" "${BENCH_OUT:?folder for the outputs}"
id=$(date +%s%N).$$; out="$BENCH_OUT/$id"; s=$(date +%s.%N)
node "$SYMBOLSPAN_JS" "$@" >"$out" 2>"$out.err"; rc=$?
printf '%s\t%s\t%s\t%.2f\t%s\t%s\n' "$id" "$PWD" "$rc" "$(echo "$(date +%s.%N)-$s"|bc)" "$(stat -c %s "$out")" "$(tr '\n\t' '  ' <<<"$*")" >> "$BENCH_LOG"
cat "$out"; [ $rc -ne 0 ] && cat "$out.err" >&2; exit $rc
