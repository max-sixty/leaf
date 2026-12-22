#!/bin/bash
# The whole drive on a runner: each engine and size writes its own notes, then all are printed.
base=$1
uv run python .cloud/board/look.py "$base" > "$OFFLOAD_OUT/look.txt" 2>&1
one() {
  timeout 1500 uv run python .cloud/board/drive.py "$base" "$1" "$2" > "$OFFLOAD_OUT/drive-$1-$2.txt" 2>&1
}
one chromium macbook &
one webkit macbook &
wait
one firefox macbook &
one chromium phone &
wait
one webkit phone
uv run python .cloud/board/kit/drive_kit.py > "$OFFLOAD_OUT/drive-kit.txt" 2>&1
cat "$OFFLOAD_OUT/look.txt"
for f in "$OFFLOAD_OUT"/drive-*.txt; do echo "##### $f"; cat "$f"; done
