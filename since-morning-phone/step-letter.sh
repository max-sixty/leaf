#!/bin/bash
# one step of git bisect: good while focus stays on the letter just saved
cd "$LEAFS/bis" && pnpm install --frozen-lockfile --prefer-offline > "$LEAFS/inst-bis.log" 2>&1 || exit 125
out=$(cd "$LEAFS/drive" && node focus.mjs lettersave up 3 bis); echo "$(git rev-parse --short HEAD)"; echo "$out" | cut -c1-90
n=$(echo "$out" | grep -c "focus=body"); o=$(echo "$out" | grep -c "focus=lf-draft")
[ $((n + o)) -lt 3 ] && exit 125; [ "$n" -ge 2 ] && exit 1; exit 0
