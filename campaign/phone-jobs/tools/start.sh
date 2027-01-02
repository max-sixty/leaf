#!/bin/bash
# start.sh JOB phone|desk [SUFFIX]: serve a run's pages and open its person's window.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
name="$1-$2${3:-}"; run="/tmp/runs/$name"; mkdir -p "$run"
if [ "$1" = fleet ]; then "$here/serve-fleet.sh" "$run" > "$run/serve.log" 2>&1; else "$here/serve.sh" "$1" "$run" > "$run/serve.log" 2>&1; fi
setsid node "$here/hand.mjs" open "$name" "$2" "$(jq -r '.[0].url' "$run/pages.json")" "$run/shots" < /dev/null > "$run/hand.log" 2>&1 &
for _ in $(seq 60); do grep -q open "$run/hand.log" 2> /dev/null && break; sleep 0.5; done
node "$here/hand.mjs" "$name" look
