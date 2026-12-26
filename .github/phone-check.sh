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
question() { # NAME PAGE COUNT ROUND: the first round finds the button by its name, the second by where it stands
  page $M $2 || return; for i in $(seq $3); do d find "Next question" --first; sleep 2; done; shot $1-before
  perl -e 'alarm 60; exec @ARGV' agent-device snapshot -i > ~/shots/$1-tree.txt 2>&1
  if [ $4 = 1 ]; then d find "Comment on this question" --first; else d press 351 109; fi
  sleep 3; shot $1-after; d type "Why is this one"; sleep 1; shot $1-typed; stop
}
reply() { # NAME DIR
  page $2 review-a-plan || return
  d gesture pan 200 650 0 -360 300; d gesture pan 200 650 0 -360 300; sleep 1; shot $1-a-before
  d find "Threads" --first; sleep 2; d find "Restoring an old backup" --first; sleep 2; d find "Reply…" --first; sleep 2
  d type "Wait, also check S3 copies"; sleep 1; shot $1-b-typed
  d home; sleep 5; d press 152 805; sleep 3; shot $1-c-back
  d find "Reply…" --first; sleep 2; shot $1-d-tapped; d type " and logs"; sleep 1; shot $1-e-more; d find "Done" --first; sleep 2; shot $1-f-done; stop
}
new() { # NAME DIR
  page $2 review-a-plan || return
  d gesture pan 200 650 0 -360 300; d gesture pan 200 650 0 -360 300; sleep 1; shot $1-a-before
  d press 140 738; sleep 2; d type "Check the logs too"; sleep 1; shot $1-b-typed
  d home; sleep 5; d press 152 805; sleep 3; shot $1-c-back
  d press 140 738; sleep 2; shot $1-d-tapped; d type " and more"; sleep 1; shot $1-e-more; d find "Done" --first; sleep 2; shot $1-f-done; stop
}
if [ -z "$IOS" ]; then
  for n in 1 2; do
    question q1-pr-walkthrough-$n pr-walkthrough 1 $n; question q2-notification-$n notification-playground 1 $n
    question q3-review-a-plan-$n review-a-plan 1 $n; question q4-ship-1-$n ship-review 1 $n; question q5-ship-2-$n ship-review 2 $n
    question q6-catch-up-$n catch-up 1 $n; question q7-alerts-$n alert-thresholds 1 $n
  done
  for n in 1 2 3; do reply main-reply-$n $M; done
  for n in 1 2 3 4 5; do reply mend-reply-$n $F; done
  for n in 1 2; do new mend-new-$n $F; done
else
  reply mend-reply-1 $F; new mend-new-1 $F; reply main-reply-1 $M; reply mend-reply-2 $F; new mend-new-2 $F
fi
echo finished
