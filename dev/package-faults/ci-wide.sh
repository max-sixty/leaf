#!/bin/bash
# The damage table on main and on this branch, then the tiers and journeys the change
# reaches, and the lint.
here="$(cd "$(dirname "$0")" && pwd)"
root="$(git rev-parse --show-toplevel)"
base="$(mktemp -d)/main"
export FAULTS="$here/faults"
py="$root/.venv/bin/python"
[ -x "$py" ] || uv sync --frozen
git fetch -q --depth 1 https://github.com/max-sixty/leaf "${BASE:?}"
git worktree add -q --detach "$base" FETCH_HEAD
echo "##### main, $BASE"
LEAF_TREE="$base" "$py" "$here/repair.py" 2>&1 | sed -n '/^repair:/,$p'
export LEAF_TREE="$root"
for repair in source empty drop; do
  echo "##### this branch"
  SAY=1 REPAIR=$repair "$py" "$here/repair.py" 2>&1 | grep '^---\|^repair:\|^|\|exit 1' | cut -c1-1500
done
echo "##### tests"
uv run --frozen pytest tests/model tests/process -q -n 4 2>&1 | tail -60
uv run --frozen pytest tests/journeys/test_interact_layer.py \
  tests/journeys/test_server_lifetime.py --run-nightly -q -n 2 2>&1 | tail -40
echo "##### lint"
uv run --frozen pre-commit run -a --hook-stage manual 2>&1 | grep -v 'Passed\|Skipped' | tail -60
git diff -U2 | head -150
