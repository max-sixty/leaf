#!/bin/sh
# More of my own cases, after the second queue.
B=chromium,firefox,webkit; T=../tables; export V=1 JOBS=3
while pgrep -f 'queue2?.sh' >/dev/null; do sleep 2; done
timeout 400 node run.mjs diffLine old,main $B 3 > $T/3-diff-line.txt 2>&1
timeout 400 node run.mjs reply main $B 3 '{"route":"escape"}' > $T/1-escape-route.txt 2>&1
timeout 400 node run.mjs phoneEdit old,main chromium,webkit 3 '{"phone":true,"long":true,"save":"Discard"}' > $T/2-discard.txt 2>&1
