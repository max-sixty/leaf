# shellcheck shell=bash
# Source this on a rented phone's machine. It stands in for the Claude Code session that
# holds a trial's pages, since no login goes on that machine: an agent elsewhere reads
# what the person sent with `next_update`, and answers with `leaf`.
ROUND="${ROUND:-$HOME/round}"
LEAF="${LEAF:-$HOME/leaf}"
export XDG_STATE_HOME="$ROUND/state"
export CLAUDECODE=1 CLAUDE_CODE_SESSION_ID=6f0d6a58-1111-4222-8333-0a1b2c3d4e5f
mkdir -p "$ROUND/pages"
# Leaf counts a session as over once its process ends, and each SSH command is its own.
if ! kill -0 "$(cat "$ROUND/owner" 2> /dev/null)" 2> /dev/null; then
  (trap "" HUP; exec sleep 9000) < /dev/null > /dev/null 2>&1 &
  echo $! > "$ROUND/owner"
fi
CLAUDE_PID="$(cat "$ROUND/owner")"
export CLAUDE_PID
leaf() { "$LEAF/bin/leaf" "$@"; }

# serve_page FOLDER: serve a copy of a folder that holds a page's index.html, its page/
# if it has one, and packages.txt, with a package's name on each line. Its address goes in
# $ROUND/links.
serve_page() {
  name="$(basename "$1")"
  page="$ROUND/pages/$name"
  set -- "$1" "$page"
  while read -r package; do set -- "$@" --package "$package"; done < "$1/packages.txt"
  source_folder="$1"
  shift
  leaf page init "$@" > /dev/null
  cp "$source_folder/index.html" "$page/"
  if [ -d "$source_folder/page" ]; then cp -R "$source_folder/page" "$page/"; fi
  leaf server start "$page" --lifetime persistent --alongside > "$page.start.json"
  leaf page claim "$page" --alongside > /dev/null
  jq -r '.source_error // empty' "$page.start.json"
  url="$(jq -r .url "$page.start.json")"
  echo "$name $url" >> "$ROUND/links"
  reaches "$(echo "$url" | sed -E 's#.*:([0-9]+)/.*#\1#')"
}
# An Android phone reaches this machine's ports one by one.
reaches() { if [ "$AGENT_DEVICE_PLATFORM" = android ]; then adb reverse "tcp:$1" "tcp:$1" > /dev/null; fi; }

# serve_message: serve a plain page of links to the pages served so far, as the message in
# which Claude sent them, at http://127.0.0.1:8900/.
serve_message() {
  mkdir -p "$ROUND/message"
  {
    echo '<!DOCTYPE html><meta name="viewport" content="width=device-width"><title>Messages</title>'
    echo '<body style="font: 17px system-ui">From Claude:'
    while read -r name url; do echo "<p><a href='$url'>$name</a></p>"; done < "$ROUND/links"
  } > "$ROUND/message/index.html"
  (trap "" HUP; exec bun -e 'Bun.serve({ hostname: "127.0.0.1", port: 8900, fetch: () => new Response(Bun.file(process.argv[1])) });' -- "$ROUND/message/index.html") \
    < /dev/null > /dev/null 2>&1 &
  reaches 8900
}

# next_update: take the person's next update on any page and print it, or say after a
# minute that there is none yet.
next_update() {
  at="$ROUND/next"
  if [ ! -f "$at.pid" ]; then
    rm -f "$at.json" "$at.end"
    (trap "" HUP; "$LEAF/bin/leaf" wait > "$at.json" 2> "$at.err"; echo $? > "$at.end") < /dev/null > /dev/null 2>&1 &
    echo $! > "$at.pid"
  fi
  for _ in $(seq 60); do
    [ -f "$at.end" ] && break
    sleep 1
  done
  if [ ! -f "$at.end" ]; then echo "nothing yet"; return; fi
  rm -f "$at.pid"
  if ! jq -e .id "$at.json" > /dev/null 2>&1; then
    echo "leaf wait ended without an update:"
    cat "$at.json" "$at.err"
    return
  fi
  leaf delivery ack "$(jq -r .id "$at.json")" > /dev/null
  jq 'del(.ack, .acknowledge)' "$at.json"
}
