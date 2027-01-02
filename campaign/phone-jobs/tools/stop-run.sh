#!/usr/bin/env bash
# stop-run.sh RUNDIR: stops what serve.sh or serve-fleet.sh started for RUNDIR, its pages'
# servers and its background processes by pid. It leaves the files, so the pages' logs can
# still be read. A `leaf wait` on the pages ends by itself once their servers have.
set -euo pipefail
if [ $# != 1 ] || [ ! -d "$1/state" ]; then echo "usage: stop-run.sh RUNDIR" >&2; exit 2; fi
RUN="$(cd "$1" && pwd)"
leaf="$(cd "$(dirname "$0")/../../.." && pwd)/bin/leaf"
export XDG_STATE_HOME="$RUN/state"
# serve-fleet.sh that failed partway has no pages.json yet.
{
  if [ -f "$RUN/pages.json" ]; then jq -r '.[].page' "$RUN/pages.json"; else
    find "$RUN/state/leaf/pages" -mindepth 1 -maxdepth 1 -type d 2> /dev/null || true; fi
} | while read -r page; do
  "$leaf" server stop "$page" > /dev/null < /dev/null || echo "couldn't stop the server of $page" >&2
done
{
  if [ -f "$RUN/pages.json" ]; then jq -r '.[] | "\(.pid) sleep"' "$RUN/pages.json"; fi
  if [ -f "$RUN/pids" ]; then cat "$RUN/pids"; fi
} | sort -u | while read -r pid command; do
  # Another program may have the pid by now.
  if [ "$(tr '\0' '\n' < "/proc/$pid/cmdline" 2> /dev/null | head -1)" = "$command" ]; then
    kill "$pid"
  fi
done
if [ -f "$RUN/sockets.dir" ]; then rm -rf -- "$(cat "$RUN/sockets.dir")"; rm "$RUN/sockets.dir"; fi
