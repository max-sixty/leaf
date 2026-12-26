#!/bin/bash
# Writes the Leaf side as Tuesday's `now` was: write.sh NAME COMMIT RUNS [REQUEST...], from the repository root. Six authors at most at once.
set -euo pipefail
name=$1 commit=$(git rev-parse --verify "$2^{commit}") runs=$3; shift 3
here=day/seconds/kit log=$PWD/.tmp/seconds; mkdir -p "$log"
uv run --frozen python $here/make_cases.py
phone=() desktop=()
for case in "$log"/cases/*.yaml; do
  request=$(basename "$case" .yaml)
  if [ $# -gt 0 ] && [[ " $* " != *" $request "* ]]; then continue; fi
  case $request in dog-pills|raised-beds|cabin-split|dads-train|concert-order|gym-letter|jumper-size|mot-sheet) phone+=("$case");; *) desktop+=("$case");; esac
done
write() {
  local window=$1 at_once=$2; shift 2
  [ $# -gt 0 ] || return 0
  timeout 7000 $here/clean.sh uv run --frozen python $here/eval_side.py "$commit" "$@" --condition leaf --harness claude-code \
    --model claude-opus-5-6 --viewport "$window" --repeat "$runs" -j "$at_once" >"$log/$name.$window.log" 2>&1 || true
}
timeout 7200 python3 $here/watch_saves.py "$log/$name.saves.jsonl" & watcher=$!
write phone 2 "${phone[@]}" & a=$!
write desktop 4 "${desktop[@]}" & b=$!
wait $a $b; kill $watcher
