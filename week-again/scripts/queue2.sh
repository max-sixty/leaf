#!/bin/sh
# Cases of my own on old and today's main, after the first queue.
B=chromium,firefox,webkit; T=../tables; export V=1 JOBS=3
while pgrep -f 'queue.sh' >/dev/null; do sleep 2; done
timeout 900 node run.mjs deskEdit old,main $B 4 '{"save":"press"}' > $T/2-desktop-long-thread.txt 2>&1
timeout 600 node run.mjs panelNews d12380 $B 3 > $T/4-after-12380.txt 2>&1
timeout 600 node run.mjs panelNews d12380 $B 3 '{"inBox":true}' > $T/4-after-12380-in-box.txt 2>&1
