#!/bin/bash
git update-ref refs/remotes/origin/main "$1"
# The checks the board's change can affect, in three engines, with the plain-page trial of Effect UI's kit.
uv run python .cloud/board/kit/drive_kit.py 2>&1 | tee "$OFFLOAD_OUT/drive-kit.txt"
for engine in chromium firefox webkit; do
  echo "##### boards $engine"
  uv run pytest -q -n 4 -p no:randomly tests/browser/widgets/test_boards.py --browser $engine 2>&1 | tail -40
done
echo "##### story"; node tests/runtime/run.mjs tests/runtime/lf-board-story.test.mjs 2>&1 | tail -30
echo "##### check:browser"; pnpm run check:browser 2>&1 | tail -8
echo "##### census"; uv run leaf-dev effect-census --check 2>&1 | tail -8
echo "##### pre-commit"; uv run pre-commit run -a --hook-stage manual 2>&1 | grep -vE "Passed|Skipped" | tail -30
