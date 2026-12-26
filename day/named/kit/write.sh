#!/bin/bash
# Writes one side: write.sh NAME COMMIT RUNS REQUEST..., from a worktree at the pages' commit. The command and its options are day/seconds/kit/write.sh's.
set -euo pipefail
name=$1 commit=$(git rev-parse --verify "$2^{commit}") runs=$3; shift 3
here=$(cd "$(dirname "$0")" && pwd) log=$PWD/.tmp/named; mkdir -p "$log"
model=$(grep -oP -- '--model \K\S+' day/seconds/kit/write.sh)
uv run --frozen python "$here/make_cases.py"
for window in phone desktop; do
  cases=()
  for request in "$@"; do
    python3 -c 'import json,sys; sys.exit(not any(r["name"]==sys.argv[2] and r["device"]==sys.argv[3] for r in json.load(open(sys.argv[1]))))' "$here/../requests/index.json" "$request" $window && cases+=("$log/cases/$request.yaml")
  done
  [ ${#cases[@]} -gt 0 ] || continue
  timeout 7000 day/seconds/kit/clean.sh uv run --frozen python day/seconds/kit/eval_side.py "$commit" "${cases[@]}" --condition leaf --harness claude-code \
    --model "$model" --viewport $window --repeat "$runs" -j 3 >"$log/$name.$window.log" 2>&1 || true
done
