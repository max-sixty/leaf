#!/bin/bash
# What the PR's numbers and trial come from. Run from the repository's root, with the
# environment and browsers `leaf-dev setup` installs. Nothing here reads a stored page.
set -u
root="$PWD"
py="$root/.venv/bin/python"
pnpm run build:browser
git worktree add -q /tmp/base d0798a9768
(cd /tmp/base && ln -s "$root/node_modules" node_modules && node build/browser/build.mjs)
for tree in /tmp/base "$root"; do
  echo "== $tree"
  for probe in lock_wait group_kill two_leaves over_http "kills 25"; do
    echo "-- $probe"
    set -- $probe
    (cd "$root/dev/event-commit" && LEAF_ROOT="$tree" timeout 900 "$py" -B "$1.py" "${@:2}" 2>&1 | tail -25)
  done
done
(cd "$root/dev/event-commit" && LEAF_ROOT="$root" "$py" -B moved.py)
for which in synthetic-moved synthetic-files; do
  echo "== the update from 90 to 91, $which"
  LEAF90=/tmp/base timeout 400 "$py" dev/event-commit/update90.py "$which"
done
