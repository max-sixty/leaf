set -u
P="$OFFLOAD_OUT/pics"
echo "== build"; pnpm run build:browser 2>&1 | tail -30; git status --short | grep -v offload | head
git diff > "$OFFLOAD_OUT/build.diff"
echo "== shots"
uv run python .tmp/queue_shots.py "$P" 2>&1 | tail -14
uv run python .tmp/phone.py "$P" now ebike-new,photo-new,walk-new,emailtop-new 2>&1 | tail -24
uv run python .tmp/shots.py "$P" . new plan-new,email-new,emailtop-new,tickets-new 1440,390 2>&1 | tail -20
for engine in firefox webkit; do
  uv run python .tmp/shots.py "$P" . new plan-new,email-new 1440,390 $engine 2>&1 | tail
done
echo "== playground tests"
uv run pytest -n 4 -q tests/browser/widgets/test_playgrounds.py tests/journeys/widgets/test_playgrounds.py 2>&1 | tail -200
echo "== other tests"
uv run pytest -n 4 -q tests/journeys/test_render_export.py tests/journeys/test_render_widgets.py tests/journeys/test_render_controls.py tests/browser/widgets/test_on_panel.py tests/browser/test_render_options.py tests/browser/controls/test_live_samples.py tests/browser/controls/test_previews.py tests/browser/controls/test_focus.py tests/browser/controls/test_status_and_news.py tests/browser/startup/test_readiness.py -k "playground or notification or digit or sample or export or focus_ring or on_me" 2>&1 | tail -80
uv run pytest -n 4 -q tests/browser/test_render_pages.py -k "playground or explorer or shadow or threshold or comparison" 2>&1 | tail -40
echo "== model"
uv run pytest -n 4 -q tests/model -k "playground or registry or question or package or style or css or vocabulary or instruction or chrome" 2>&1 | tail -40
echo "== lint"
uv run pre-commit run -a --hook-stage manual 2>&1 | grep -vE "Passed|Skipped" | tail -80
