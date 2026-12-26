#!/bin/bash
# Each trial opens a page of its own on the iPhone, does what the reports did and takes pictures.
mkdir -p ~/shots; exec > >(tee ~/shots/log.txt) 2>&1
d() { perl -e 'alarm 120; exec @ARGV' agent-device "$@" 2>&1 | cut -c1-160 | tail -3; }
shot() { d screenshot ~/shots/$1.png --pixel-density 1 > /dev/null; echo "[$1] $(date +%T)"; }
serve() { # DIR NAME: prints the address of a fresh copy
  (cd "$1" && exec uv run leaf-dev preview "$2") > ~/serve.txt 2>&1 < /dev/null & P=$!
  for i in $(seq 90); do U=$(grep -oE 'http://[^ ]+' ~/serve.txt | head -1); [ -n "$U" ] && return; sleep 1; done
  echo "NOT SERVED $2"; tail -5 ~/serve.txt; return 1
}
stop() { kill $P 2>/dev/null; wait $P 2>/dev/null; }
page() { serve "$1" "$2" || return 1; d open "$U" --no-snapshot; d wait text "Next question" 20000; sleep 4; }
M=$PWD; F=~/mend
snapshot() { perl -e 'alarm 60; exec @ARGV' agent-device snapshot -i > ~/shots/$1-tree.txt 2>&1; }
question() { # NAME PAGE X Y: the question's Comment button stands at X, Y
  page $M $2 || return; d find "Next question" --first; sleep 2; shot $1-before; d press $3 $4
  sleep 3; shot $1-after; d type "Why is this one"; sleep 1; shot $1-typed; stop
}
reply() { # NAME DIR
  page $2 review-a-plan || return
  d gesture pan 200 650 0 -360 300; d gesture pan 200 650 0 -360 300; sleep 1; shot $1-a-before
  d find "Threads" --first; sleep 2; d find "Restoring an old backup" --first; sleep 2; d find "Reply…" --first; sleep 2
  d type "Wait, also check S3 copies"; sleep 1; shot $1-b-typed
  d home; sleep 5; d press 152 805; sleep 3; shot $1-c-back
  snapshot $1; d press ${3:-150 777}; sleep 2; shot $1-d-tapped; d type " and logs"; sleep 1; shot $1-e-more; d find "Done" --first; sleep 2; shot $1-f-done; stop
}
new() { # NAME DIR
  page $2 review-a-plan || return
  d gesture pan 200 650 0 -360 300; d gesture pan 200 650 0 -360 300; sleep 1; shot $1-a-before
  d press 140 777; sleep 2; d type "Check the logs too"; sleep 1; shot $1-b-typed
  d home; sleep 5; d press 152 805; sleep 3; shot $1-c-back
  snapshot $1; d press 140 777; sleep 2; shot $1-d-tapped; d type " and more"; sleep 1; shot $1-e-more; d find "Done" --first; sleep 2; shot $1-f-done; stop
}
job() { # NAME DIR: the nightly job, from the mend's copy of its test
  (cd "$2"; cp $F/tests/e2e/phones/jobs.spec.ts tests/e2e/phones/jobs.spec.ts
   pnpm run test:e2e --project=phones --reporter=list -g "leave the browser" 2>&1 | tail -40; cp -r .tmp/test-results/playwright ~/shots/$1 2>/dev/null)
}
for n in 1 2 3; do new mend-new-$n $F; done
for n in 1 2; do new main-new-$n $M; done
job job-mend $F; job job-main $M; job job-mend-again $F
echo finished
