#!/bin/bash
# serve.sh JOB RUNDIR: a fresh copy of a job's page, served and held by a stand-in session.
# Prints its address, and writes RUNDIR/pages.json for next.mjs.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"; leaf="$here/../../../bin/leaf"
job="$1"; run="$2"; mkdir -p "$run"
export XDG_STATE_HOME="$run/state" CLAUDECODE=1 CLAUDE_CODE_SESSION_ID
CLAUDE_CODE_SESSION_ID="$(cat /proc/sys/kernel/random/uuid)"
setsid sleep 14400 < /dev/null > /dev/null 2>&1 & CLAUDE_PID=$!; export CLAUDE_PID
page="$run/page"; packages=()
while read -r p; do [ -n "$p" ] && packages+=(--package "$p"); done < "$here/../pages/$job/packages.txt"
"$leaf" page init "${packages[@]}" "$page" > /dev/null
cp "$here/../pages/$job/index.html" "$page/"
if [ -d "$here/../pages/$job/page" ]; then cp -R "$here/../pages/$job/page" "$page/"; fi
if [ -d "$here/../pages/$job/media" ]; then for f in "$here/../pages/$job/media"/*; do "$leaf" page media "$page" "$f" > /dev/null; done; fi
"$leaf" server start "$page" --lifetime persistent > "$run/start.json"
"$leaf" page claim "$page" > /dev/null
jq -r '.source_error // empty' "$run/start.json" >&2
jq --arg s "$CLAUDE_CODE_SESSION_ID" --argjson pid "$CLAUDE_PID" --arg n "$job" '[{name: $n, page: .page, session: $s, pid: $pid, url: .url}]' "$run/start.json" > "$run/pages.json"
jq -r '.[0].url' "$run/pages.json"
