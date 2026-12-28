#!/bin/sh
# The tables that follow the first four, one after another, three plays at once.
B=chromium,firefox,webkit; T=../tables; export V=1 JOBS=3
while pgrep -f 'run.mjs (reply|phoneEdit|panelNews) old,new,main' >/dev/null; do sleep 2; done
timeout 900 node run.mjs diffBox old,new,main $B 4 > $T/3-diff-box.txt 2>&1
timeout 600 node run.mjs reply p12340,c12340 $B 3 > $T/1-blame.txt 2>&1
timeout 600 node run.mjs phoneEdit p11785,c11785 $B 3 '{"phone":true,"long":true}' > $T/2-blame.txt 2>&1
timeout 600 node run.mjs diffBox p12326,c12326 $B 3 > $T/3-blame.txt 2>&1
timeout 600 node run.mjs panelNews p11438,c11438 $B 3 > $T/4-blame.txt 2>&1
