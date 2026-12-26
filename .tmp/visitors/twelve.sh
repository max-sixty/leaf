# Two of the comments, twelve visits each.
B=https://leaf-website-dev.maxsixty.workers.dev; O="$OFFLOAD_OUT"; P=.venv/bin/python
now() { date -u +%FT%T; }
now > "$O/start"; curl -sI $B/ | grep -i leaf-release > "$O/release"
S=""; for i in 1 2 3 4 5 6 7 8 9 10 11 12; do S="$S release-notes@desk:talk:2 review-a-plan@desk:talk:2"; done
$P .tmp/visitors/every.py $B 9 14 $S > "$O/every.out" 2>&1; now > "$O/end"
curl -sI $B/ | grep -i leaf-release >> "$O/release"; wc -l "$O/every.jsonl"
