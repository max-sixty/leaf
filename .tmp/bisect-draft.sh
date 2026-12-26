set -u
export PATH="$RUNNER_TEMP/bun/node_modules/.bin:$PATH"
npm install --silent --prefix "$RUNNER_TEMP/bun" bun@1.4.5
D="$RUNNER_TEMP/leafbisect"; git clone -q https://github.com/max-sixty/leaf "$D"; cd "$D"
uv run --frozen leaf-dev setup >/dev/null 2>&1
uv run --frozen playwright install --with-deps chromium >/dev/null 2>&1
cat > "$RUNNER_TEMP/step.sh" <<'S'
#!/bin/bash
pnpm install --frozen-lockfile --ignore-scripts >/dev/null 2>&1
uv run --frozen pytest -q tests/browser/test_render_application_boundary.py -k without_losing_thread_draft > /tmp/step.log 2>&1
code=$?
echo "STEP $(git log -1 --format='%h %s') -> $code $(tail -1 /tmp/step.log | cut -c1-100)"
[ $code -eq 0 ] && exit 0
grep -q "Keep this unfinished answer across" /tmp/step.log && exit 1
tail -5 /tmp/step.log; exit 125
S
chmod +x "$RUNNER_TEMP/step.sh"
for c in origin/main 50fb79d29f 6f5504a8c3 6f5504a8c3^; do git checkout -q "$c"; "$RUNNER_TEMP/step.sh"; done
git bisect start fe346bbb0b 50fb79d29f >/dev/null
git bisect run "$RUNNER_TEMP/step.sh" | grep -E 'STEP|is the first bad|skip'
git show --stat --format='%h %an %s' refs/bisect/bad | head -30
git bisect reset >/dev/null 2>&1
