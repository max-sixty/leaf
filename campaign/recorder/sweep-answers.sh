#!/bin/bash
# sweep-answers.sh OUT JOBS RUNS... — each RUN is page:browser:route; a run whose file stands is left alone.
out=$1; jobs=$2; shift 2; mkdir -p "$out"
printf '%s\n' "$@" | xargs -P "$jobs" -I{} bash -c '
IFS=: read -r page browser route <<< "{}"
[ -e "'"$out"'/${page/\//-}.$browser.$route.json" ] || timeout 420 bun campaign/recorder/recorder-answers.mjs "$page" --browser=$browser --route=$route --out="'"$out"'" --max=${MAX:-16} --minutes=${MINUTES:-3} > "'"$out"'/${page/\//-}.$browser.$route.log" 2>&1 || echo "FAILED {}"
tail -1 "'"$out"'/${page/\//-}.$browser.$route.log"'
