#!/bin/bash
# bisect.sh GOOD BAD TEST : halves the commits between that touch what a page runs. TEST gets the worktree's name in $V;
# it exits 0 where the old behavior holds, 1 where the new does, anything else to try once more. T names the worktree.
D=$(cd "$(dirname "$0")" && pwd); T=${T:-bis}; cd "$WT/$T" || exit 1
mapfile -t C < <(git rev-list --reverse "$1..$2" -- browser packages server/ ':!*.md' ':!*.test.*'); lo=-1; hi=$((${#C[@]}-1))
while [ $((hi-lo)) -gt 1 ]; do m=$(((lo+hi)/2)); git checkout -q --detach "${C[$m]}"
  for t in 1 2 3; do (cd "$D"; V=$T timeout 58 bash -c "$3") >/dev/null 2>&1; r=$?; [ $r -le 1 ] && break; done
  echo "$r $(git log -1 --format='%h %s')" | cut -c1-110; [ $r = 0 ] && lo=$m || hi=$m; [ $r -gt 1 ] && echo unsure; done
echo "FIRST: $(git log -1 --format='%h %s' "${C[$hi]}")"
