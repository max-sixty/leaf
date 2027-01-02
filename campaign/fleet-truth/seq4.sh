#!/usr/bin/env bash
# the rest: what a mended lab script runs again
while pgrep -f "run.mjs kill-idle" >/dev/null; do sleep 2; done
./batch.sh /root/ft/H 8828 'resume-second-*' 'error-*-wake' error-asking background-bash box-killed box-error > /root/ft/H.log 2>&1
./batch.sh /root/ft/R 8829 'race-*' > /root/ft/R.log 2>&1
./batch.sh /root/ft/D2 8830 kill-pageless sleep-working page-release page-deleted page-server-stopped page-taken-up page-taken-from-dead four-pages second-page-later retitled box-permit resume-after-kill thread-ask-page comment-mid-turn > /root/ft/D2.log 2>&1
./batch.sh /root/ft/G 8827 --at-once 1 fleet-restart fleet-restart-quick > /root/ft/G.log 2>&1
