#!/usr/bin/env bash
# Stops what serve-fleet.sh started for RUNDIR: its pages' servers, and its background
# processes by pid. It leaves RUNDIR's files, so the pages' logs can still be read.
set -euo pipefail
[ $# = 1 ] && [ -f "$1/env.sh" ] || { echo "usage: stop-run.sh RUNDIR" >&2; exit 2; }
RUN="$(cd "$1" && pwd)"
# shellcheck source=/dev/null
. "$RUN/env.sh"
for page in "$RUN"/state/leaf/pages/*/; do
  leaf server stop "$page" > /dev/null || echo "couldn't stop the server of $page" >&2
done
while read -r pid command; do
  # Another program may have the pid by now.
  if [ "$(tr '\0' '\n' < "/proc/$pid/cmdline" 2> /dev/null | head -1)" = "$command" ]; then
    kill "$pid"
  fi
done < "$RUN/pids"
if [ -f "$RUN/sockets.dir" ]; then rm -rf -- "$(cat "$RUN/sockets.dir")"; fi
rm -f "$RUN/sockets.dir"
