#!/bin/bash
# The second round: three engines beside the plain-page trial of Effect UI's kit.
git update-ref refs/remotes/origin/main "$3"
one() { timeout 1500 uv run python .cloud/board/chase.py "$1" "$2" "$3" > "$OFFLOAD_OUT/chase-$3.txt" 2>&1; }
one "$1" "$2" firefox &
one "$1" "$2" webkit &
wait
one "$1" "$2" chromium
uv run python .cloud/board/kit/drive_kit.py > "$OFFLOAD_OUT/chase-kit.txt" 2>&1
uv run leaf-dev effect-census --check > "$OFFLOAD_OUT/chase-census.txt" 2>&1
echo "census exit $?" >> "$OFFLOAD_OUT/chase-census.txt"
for f in "$OFFLOAD_OUT"/chase-*.txt; do echo "##### $f"; cut -c1-700 "$f"; done
