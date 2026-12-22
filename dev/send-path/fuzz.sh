# Random schedules, four at a time: `bash dev/send-path/fuzz.sh ENGINE SEEDS [SEEDS...]`,
# where a range ending in `u` restarts the server under an updated Leaf.
export LEAF_ROOT="$PWD" PYTHONDONTWRITEBYTECODE=1
engine=$1
shift
out=${OFFLOAD_OUT:-/tmp}
printf '%s\n' "$@" | xargs -P 4 -I{} sh -c '
  range=$(echo {} | tr -d u)
  updates=$(case {} in *u) echo --updates;; esac)
  timeout 2700 .venv/bin/python dev/send-path/fuzz.py --engine '"$engine"' --seeds $range --steps 14 $updates --out '"$out"'/runs-{}.jsonl > '"$out"'/seeds-{}.txt 2>&1'
cat "$out"/seeds-*.txt
grep -h '^seed' "$out"/seeds-*.txt | sort | awk '{print $5}' | sort | uniq -c
