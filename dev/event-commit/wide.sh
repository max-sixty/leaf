# Everything but tests/browser: build, gates, lint, the first tier, kill probes, journeys.
set -u
out="$OFFLOAD_OUT"
summary="$out/summary.txt"
step() {
  local name="$1"
  shift
  local began=$SECONDS
  "$@" >"$out/$name.log" 2>&1
  echo "$name exit=$? $((SECONDS - began))s" | tee -a "$summary"
}
tail_of() { grep -aE '^(FAILED|ERROR)|passed|failed' "$out/$1.log" | tail -150; }

step build pnpm run build:browser
git diff --binary >"$out/build.patch"
git diff --stat | tee -a "$summary"
step check pnpm run check
step model uv run --frozen pytest tests/model tests/process tests/smoke -n 4 -q
tail_of model
export LEAF_ROOT="$PWD"
py="$PWD/.venv/bin/python"
cd dev/event-commit
step group_kill timeout 300 "$py" -B group_kill.py
step kills timeout 900 "$py" -B kills.py 25
step race_same timeout 900 "$py" -B race.py same 30
step race_reply timeout 900 "$py" -B race.py reply 30
step race_steps timeout 1800 "$py" -B race.py steps
step moved timeout 300 "$py" -B moved.py
step over_http timeout 300 "$py" -B over_http.py
step two_leaves timeout 300 "$py" -B two_leaves.py
cd "$LEAF_ROOT"
for probe in group_kill kills race_same race_reply race_steps moved over_http two_leaves; do
  echo "-- $probe"
  tail -20 "$out/$probe.log"
done
git fetch -q --depth 1 origin main && git worktree add -q --detach /tmp/base FETCH_HEAD
git -C /tmp/base log -1 --format='base %h %s' | tee -a "$summary"
grep -n PROTOCOL_VERSION -r /tmp/base/src/leaf --include=*.py | head -3
ln -s "$PWD/node_modules" /tmp/base/node_modules
step base_build bash -c 'cd /tmp/base && node build/browser/build.mjs'
for which in synthetic-moved synthetic-files synthetic-first; do
  LEAF90=/tmp/base step "update90_$which" timeout 600 "$py" dev/event-commit/update90.py "$which"
  echo "-- $which"
  tail -80 "$out/update90_$which.log"
done
cd dev/event-commit
for tree in /tmp/base "$OLDPWD"; do
  export LEAF_ROOT="$tree"
  name=lock_wait_$(basename "$tree")
  step "$name" timeout 900 "$py" -B lock_wait.py
  tail -12 "$out/$name.log"
done
cd - >/dev/null
unset LEAF_ROOT
step dev uv run --frozen pytest dev/tests -n 4 -q --ignore=dev/tests/browser
tail_of dev
step dev-node pnpm run test:dev-node
step journeys timeout 5400 uv run --frozen pytest tests/journeys -n 3 -q --run-nightly
tail_of journeys
step browser timeout 6000 uv run --frozen pytest -n 3 -q --run-nightly --browser chromium \
  tests/browser/projection tests/browser/startup tests/browser/threads/test_targets.py \
  tests/browser/test_composition.py tests/browser/test_render_anchors.py \
  tests/browser/test_render_floating_panel.py tests/browser/controls/test_previews.py
tail_of browser
git worktree add -q --detach "$RUNNER_TEMP/lint"
git diff | (cd "$RUNNER_TEMP/lint" && git apply --allow-empty)
ln -s "$PWD/node_modules" "$RUNNER_TEMP/lint/node_modules"
root="$PWD"
cd "$RUNNER_TEMP/lint"
rm -f .offload-command.sh .github/workflows/offload.yaml
step lint uv run --project "$root" pre-commit run --all-files --hook-stage manual --show-diff-on-failure --color=never
grep -aE 'Failed' -A 25 "$out/lint.log" | head -150
cat "$summary"
