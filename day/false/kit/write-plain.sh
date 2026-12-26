#!/bin/bash
# Writes the plain side as Tuesday's `plain4` was, with day/seconds/kit/write.sh and one word of it changed: write-plain.sh NAME COMMIT RUNS REQUEST...
set -euo pipefail
sed 's/--condition leaf/--condition html/' day/seconds/kit/write.sh > day/seconds/kit/.write-plain.sh
exec bash day/seconds/kit/.write-plain.sh "$@"
