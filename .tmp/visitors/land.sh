# 186 comments on the example pages of the development site, while 96 of the same go to leaf.page from this machine, so that the two are timed alike; then every control pressed, and two comments at once.
B=https://leaf-website-dev.maxsixty.workers.dev; O="$OFFLOAD_OUT"; P=.venv/bin/python
now() { date -u +%FT%T; }
mkdir -p "$O/live" "$O/press"; now > "$O/start"; curl -sI $B/ | grep -i leaf-release > "$O/release"; curl -sI https://leaf.page/ | grep -i leaf-release > "$O/live/release"
specs() { $P -c "import json;v=json.load(open('.tmp/visitors/visits.json'))[$1];print(' '.join(f\"{x['page']}@desk:talk:{x['visit']}\" for x in v))"; }
OFFLOAD_OUT="$O/live" $P .tmp/visitors/every.py https://leaf.page 5 6 $(specs ::2 | cut -d' ' -f1-48) > "$O/live.out" 2>&1 & live=$!
$P .tmp/visitors/every.py $B 9 11 $(specs :) > "$O/every.out" 2>&1; now > "$O/end"
wait $live; now > "$O/live/end"
S=""; for p in alert-review alert-thresholds cafe-takings catch-up code-comparison deploy-config edit-a-draft heat-loss ideas-to-implement incident-report live-progress motion-playground notification-playground orders-store p-values payment-retry pr-walkthrough release-notes review-a-fix review-a-plan review-parts shadow-scale ship-review; do S="$S $p@desk:press:0"; done
now > "$O/press/start"; OFFLOAD_OUT="$O/press" $P .tmp/visitors/every.py $B 8 14 $S > "$O/press.out" 2>&1; now > "$O/press/end"
$P .tmp/visitors/two.py $B "$O" cafe-takings:0:2 alert-thresholds:0:1 data-explorer:0:1 alert-review:0:1 queue:0:1 ship-review:0:1 review-a-plan:0:1 payment-retry:0:1 incident-report:0:1 catch-up:0:1 > "$O/two.out" 2>&1; now > "$O/two-end"
wc -l "$O/every.jsonl" "$O/live/every.jsonl" "$O/press/every.jsonl" "$O/two.jsonl"
