#!/usr/bin/env bash
# Plays mixed histories on the Leaf of one commit:
#
#     dev/history_fuzz/mixed.sh <commit> --histories 60 --seed 1 --jobs 4 [--out DIR]
#     dev/history_fuzz/mixed.sh <commit> --replay FILE [--times 3]
#
# It needs git, uv and bun. The commit's Leaf goes in a folder of its own under
# ~/.cache/leaf-mixed (or $MIXED_HOME), beside a second copy whose layer differs by a line,
# which stands for a later Leaf that a history updates to. `mixed.md` says how it works.
set -euo pipefail

[ $# -ge 1 ] || { sed -n '2,12s/^# \{0,1\}//p' "$0"; exit 2; }
wanted=$1
shift
repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
export PATH="$PATH:$HOME/.bun/bin:$HOME/.local/bin"
for tool in uv bun; do
  command -v $tool >/dev/null || { echo "mixed.sh needs $tool" >&2; exit 2; }
done

full() { git -C "$repo" rev-parse --verify --quiet "$1^{commit}"; }
# A branch is played as it is on the remote now, and a commit as it is here if it is here.
if git -C "$repo" fetch --quiet origin "$wanted" 2>/dev/null; then
  commit=$(git -C "$repo" rev-parse FETCH_HEAD)
else
  commit=$(full "$wanted") || { git -C "$repo" fetch --quiet origin && commit=$(full "$wanted"); } ||
    { echo "no commit $wanted here or on origin" >&2; exit 2; }
fi

home=${MIXED_HOME:-$HOME/.cache/leaf-mixed}/$commit
if [ ! -e "$home/ready" ]; then
  echo "checking out $commit" >&2
  for copy in leaf later; do
    mkdir -p "$home/$copy"
    git -C "$repo" archive "$commit" | tar -x -C "$home/$copy"
  done
  echo '/* A later Leaf, whose layer differs by this line. */' >>"$home/later/packages/default/defaults.css"
  touch "$home/ready"
fi

# The player runs the first bun on PATH, which has to be as new as this commit's launcher asks.
needs=$(sed -n 's/.*bun (>= \([0-9.]*\)).*/\1/Ip' "$home/leaf/bin/leaf" | head -1)
has=$(bun --version)
if [ -n "$needs" ] && [ "$(printf '%s\n' "$needs" "$has" | sort -V | head -1)" != "$needs" ]; then
  echo "$commit needs Bun $needs or later, and $(command -v bun) is $has. Put a newer one first on" >&2
  echo "PATH: https://bun.sh/install, or npm install --prefix DIR bun@latest and DIR/node_modules/.bin" >&2
  exit 2
fi

# The player's Python and its three browsers are this checkout's, whichever Leaf it plays.
cd "$repo"
starts='from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    for kind in (p.chromium, p.firefox, p.webkit):
        kind.launch().close()'
if ! uv run --frozen --quiet python -c "$starts" >/dev/null 2>&1; then
  echo "setting up the browsers, which takes a few minutes" >&2
  uv run --frozen leaf-dev setup >&2
fi
exec uv run --frozen --quiet python "$repo/dev/history_fuzz/mixed.py" --leaf "$home/leaf,$home/later" "$@"
