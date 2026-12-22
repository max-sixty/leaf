set -x
uv run pytest --run-nightly -n 3 -p no:randomly \
  "tests/browser/margin/test_card_reply.py::test_the_answer_to_a_comment_sent_low_in_the_window_shows_whole" \
  tests/browser/test_render_send_placement.py \
  tests/journeys/test_render_send_placement.py \
  tests/browser/widgets/test_charts.py > "$OFFLOAD_OUT/tests.log" 2>&1
grep -E "^(FAILED|ERROR)|passed|failed" "$OFFLOAD_OUT/tests.log" | tail -20
mkdir -p "$OFFLOAD_OUT/planets"
for engine in chromium firefox; do
PLANETS_OUT="$OFFLOAD_OUT/planets/$engine" uv run leaf-dev probe examples/data-explorer.html --viewport macbook --browser $engine --journey .tmp/planets/journey.py --base 5c3ed0de5439860208992e44e914bb7e22dbfa2b 2>&1 | grep '^{' | python3 -c "
import json,sys
for line in sys.stdin:
    d=json.loads(line); print(d['arm'], d['commit'][:10], d.get('failed')); r=d.get('result') or {}
    for k,v in r.items(): print(' ', k, v and v['card'], v and [m['rect'] for m in v['msgs']], v and [n['text'] for n in v['news']])
"
done
SURVEY_BASE=5c3ed0de5439860208992e44e914bb7e22dbfa2b uv run python .tmp/survey/survey.py 0 1 "$OFFLOAD_OUT/survey" > "$OFFLOAD_OUT/survey.log" 2>&1 &
uv run leaf-dev placement cards --base 5c3ed0de5439860208992e44e914bb7e22dbfa2b > "$OFFLOAD_OUT/cards.log" 2>&1
tail -15 "$OFFLOAD_OUT/cards.log"
cp -R .tmp/cards "$OFFLOAD_OUT/cards"
wait
grep -E "phase|Traceback|Error" "$OFFLOAD_OUT/survey.log" | head -20
python3 .tmp/survey/tally.py "$OFFLOAD_OUT/survey"
