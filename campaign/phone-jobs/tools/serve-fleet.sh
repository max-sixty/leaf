#!/usr/bin/env bash
# Stands up the fleet job in RUNDIR, from nothing: four pages, each served and held by a
# stand-in session of its own, and a Fleet page held by a fifth.
#   serve-fleet.sh RUNDIR     writes RUNDIR/pages.json and prints Fleet's url
# A stand-in session is a `sleep` with a uuid. To act as one afterwards, source
# RUNDIR/env.sh and call `as SESSION PID leaf ...`. `stop-run.sh RUNDIR` ends it all.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
[ $# = 1 ] || { echo "usage: serve-fleet.sh RUNDIR" >&2; exit 2; }
[ ! -e "$1/pages.json" ] || { echo "$1 already holds a run" >&2; exit 1; }
mkdir -p "$1"
RUN="$(cd "$1" && pwd)"
mkdir -p "$RUN/state/leaf/pages" "$RUN/claude/sessions" "$RUN/bin"

# Unix sockets take only a short path, which RUNDIR may not be.
sockets="$(mktemp -d /tmp/fleet-run.XXXXXX)"
echo "$sockets" > "$RUN/sockets.dir"
: > "$RUN/pids"

# Fleet's New session runs `claude`. No run may start a real one.
cat > "$RUN/bin/claude" << 'EOF'
#!/bin/sh
echo "Claude Code can't start another session just now. Try again later." >&2
exit 1
EOF
chmod +x "$RUN/bin/claude"

cat > "$RUN/env.sh" << EOF
# shellcheck shell=bash
# Leaf and Claude Code's records of this run only, and nothing of the caller's session.
while read -r name; do unset "\$name"; done < <(compgen -e | grep -E '^(CLAUDE|LEAF_|AI_AGENT|CODEX|ANTIGRAVITY)' || true)
export XDG_STATE_HOME='$RUN/state' XDG_CONFIG_HOME='$RUN/config' CLAUDE_CONFIG_DIR='$RUN/claude'
export PATH='$RUN/bin':"\$PATH"
leaf() { '$repo/bin/leaf' "\$@"; }
# as SESSION PID COMMAND...: run a command as that session's own.
as() {
  local session="\$1" pid="\$2"
  shift 2
  (export CLAUDECODE=1 CLAUDE_CODE_SESSION_ID="\$session" CLAUDE_PID="\$pid"; "\$@")
}
EOF
# shellcheck source=/dev/null
. "$RUN/env.sh"

# Takes what Leaf writes to an idle session to wake it, as Claude Code would. Without it
# Leaf says that nothing wakes the session. Whoever plays the session reads the update
# with `leaf wait`.
start() { # start COMMAND...: in the background, its pid kept for stop-run.sh
  setsid "$@" < /dev/null > /dev/null 2>> "$RUN/background.err" &
  started=$!
  echo "$started $1" >> "$RUN/pids"
}
start bun -e '
  const dir = process.argv[1];
  for (const name of process.argv.slice(2))
    Bun.listen({ unix: `${dir}/${name}.sock`, socket: { data() {} } });
' -- "$sockets" fleet venue budget newsletter website

# session NAME TITLE FOLDER: a stand-in session, in $session and $pid.
session() {
  session="$(cat /proc/sys/kernel/random/uuid)"
  start sleep 14400
  pid=$started
  mkdir -p "$RUN/studio/$3"
  jq -n --arg id "$session" --argjson pid "$pid" --arg name "$2" --arg cwd "$RUN/studio/$3" \
    --arg socket "$sockets/$1.sock" --argjson at "$(date +%s%3N)" \
    '{sessionId: $id, pid: $pid, name: $name, cwd: $cwd, status: "idle",
      statusUpdatedAt: $at, messagingSocketPath: $socket}' \
    > "$RUN/claude/sessions/$pid.json"
  echo '{"peerToken": "stand-in"}' > "$RUN/claude/sessions/$pid.key"
  cd "$RUN/studio/$3"
}

# hold NAME DIRECTORY: serve a page and claim it for the session just started.
hold() {
  local served url error
  served="$(as "$session" "$pid" leaf server start "$2" --lifetime persistent)"
  as "$session" "$pid" leaf page claim "$2" > /dev/null
  url="$(jq -r .url <<< "$served")"
  error="$(jq -r '.source_error // empty' <<< "$served")"
  [ -z "$error" ] || { echo "$1: $error" >&2; exit 1; }
  jq -nc --arg name "$1" --arg page "$2" --arg session "$session" --argjson pid "$pid" \
    --arg url "$url" '{$name, $page, $session, $pid, $url}' >> "$RUN/pages.jsonl"
}

# page NAME TITLE FOLDER
page() {
  local directory="$RUN/state/leaf/pages/$1" source="$here/../pages/fleet/$1" package
  local packages=()
  while read -r package; do packages+=(--package "$package"); done < "$source/packages.txt"
  session "$@"
  leaf page init "${packages[@]}" "$directory" > /dev/null
  cp "$source/index.html" "$directory/"
  hold "$1" "$directory"
}

page budget "Budget for 2027" accounts
page newsletter "Spring newsletter" newsletter
page venue "Find a room for the party" party
page website "Fix the website list" website
as "$session" "$pid" leaf thread create "$RUN/state/leaf/pages/website" --quote "contact form" \
  --title "Where the contact form sends" --question \
  --text "The contact form sends to studio@ and to your own address. Which should I keep?" \
  > /dev/null

# What `start.ts` does, but for the real session it would start: the page is claimed first.
session fleet "Fleet" studio
fleet="$RUN/state/leaf/pages/fleet"
leaf page init --package ui --package fleet "$fleet" > /dev/null
bun -e '
  const source = await Bun.file(process.argv[1]).text();
  await Bun.write(process.argv[2], source.match(/const STUB_HTML = `\\\n([^`]+)`/)[1]);
' -- "$repo/packages/fleet/scripts/start.ts" "$fleet/index.html"
hold fleet "$fleet"

# Fleet dates a quiet session's row by when it last began a `leaf wait` with nothing to
# take, so each begins one and is stopped. Whoever plays it starts its own.
while read -r directory id own; do
  setsid env CLAUDECODE=1 CLAUDE_CODE_SESSION_ID="$id" CLAUDE_PID="$own" "$repo/bin/leaf" wait \
    < /dev/null > /dev/null 2>> "$RUN/background.err" &
  waiting=$!
  until grep -q '"kind":"handoff"' < <(leaf page events "$directory"); do sleep 0.3; done
  kill -- "-$waiting"
done < <(jq -r '"\(.page) \(.session) \(.pid)"' "$RUN/pages.jsonl")

# The order, as Fleet's agent gives it: numbered by the listing `rows` prints.
order() { as "$session" "$pid" leaf package run fleet order.ts "$1" "$fleet"; }
until order rows > "$RUN/rows.txt" && [ "$(grep -c '^\[[0-9]' "$RUN/rows.txt")" = 4 ] \
  && grep -q "message: " "$RUN/rows.txt"; do sleep 0.5; done
row() { sed -nE "s/^\[([0-9]+)\].* $1\$/\1/p" "$RUN/rows.txt"; }
jq -n --argjson venue "$(row "Studio party venue")" --argjson website "$(row "Website fixes")" \
  --argjson newsletter "$(row "Spring newsletter")" --argjson budget "$(row "Studio budget 2027")" '{
  goals: [
    {id: "party", title: "Hold the spring party",
     says: "Three rooms are on hold until 22 January. The newsletter goes out on 2 March."},
    {id: "website", title: "Put the website right",
     says: "Six of the eight fixes are live. New team photographs come on 18 January."},
    {id: "money", title: "Keep to the 2027 budget",
     says: "£15,365 of the £74,560 planned has gone, and no line is over."}
  ],
  order: [
    {row: $venue, goal: "party", why: "booking waits on you"},
    {row: $newsletter, goal: "party", why: "needs the party date"},
    {row: $website, goal: "website", why: "double mail waits on you"},
    {row: $budget, goal: "money", why: "brought up to date on Mondays"}
  ]}' | order set > /dev/null

jq -s 'sort_by(.name != "fleet")' "$RUN/pages.jsonl" > "$RUN/pages.json"
rm "$RUN/pages.jsonl" "$RUN/rows.txt"
jq -r '.[0].url' "$RUN/pages.json"
