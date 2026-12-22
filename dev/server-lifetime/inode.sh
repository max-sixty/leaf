#!/bin/sh
# Whether a page's log made again at its path, after the page was deleted, gets the inode
# number the first one had. Each round makes a page-like folder, writes the log the way
# `start_log` does (a temporary file renamed into place), deletes the folder and repeats.
at=${1:-/tmp/inode-lab}
mkdir -p "$at"
df -T "$at" 2>/dev/null | tail -1 || df "$at" | tail -1
make() {
  mkdir -p "$at/page/revisions"
  echo '{}' > "$at/page/layer.json"
  : > "$at/page/.leaf-x.tmp"
  mv "$at/page/.leaf-x.tmp" "$at/page/events.jsonl"
  ls -i "$at/page/events.jsonl" | awk '{print $1}'
}
same=0
rounds=20
for n in $(seq $rounds); do
  first=$(make)
  rm -r "$at/page"
  second=$(make)
  rm -r "$at/page"
  [ "$first" = "$second" ] && same=$((same + 1))
done
echo "same inode after delete and remake: $same of $rounds"
