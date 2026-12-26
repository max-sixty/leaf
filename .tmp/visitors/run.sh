# 186 comments on the example pages, the longest page again, every control pressed, then two comments at once.
B=https://leaf-website-dev.maxsixty.workers.dev; O="$OFFLOAD_OUT"; P=.venv/bin/python
now() { date -u +%FT%T; }
mkdir -p "$O/long" "$O/press"; now > "$O/start"; curl -sI $B/ | grep -i leaf-release > "$O/release"
S=$($P -c "import json;print(' '.join(f\"{v['page']}@desk:talk:{v['visit']}\" for v in json.load(open('.tmp/visitors/visits.json'))))")
$P .tmp/visitors/every.py $B 10 14 $S > "$O/every.out" 2>&1; now > "$O/mid"
L="payment-retry@desk:talk:0 payment-retry@desk:talk:1 payment-retry@desk:talk:2"
OFFLOAD_OUT="$O/long" $P .tmp/visitors/every.py $B 9 14 $L $L $L > "$O/long.out" 2>&1; now > "$O/end"
S=""; for p in alert-review alert-thresholds cafe-takings catch-up code-comparison deploy-config edit-a-draft heat-loss ideas-to-implement incident-report live-progress motion-playground notification-playground orders-store p-values payment-retry pr-walkthrough release-notes review-a-fix review-a-plan review-parts shadow-scale ship-review; do S="$S $p@desk:press:0"; done
now > "$O/press/start"; OFFLOAD_OUT="$O/press" $P .tmp/visitors/every.py $B 8 14 $S > "$O/press.out" 2>&1; now > "$O/press/end"
$P .tmp/visitors/two.py $B "$O" cafe-takings:0:2 alert-thresholds:0:1 data-explorer:0:1 alert-review:0:1 queue:0:1 ship-review:0:1 review-a-plan:0:1 payment-retry:0:1 incident-report:0:1 catch-up:0:1 > "$O/two.out" 2>&1; now > "$O/two-end"
wc -l "$O/every.jsonl" "$O/press/every.jsonl" "$O/two.jsonl"
