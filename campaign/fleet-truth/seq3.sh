#!/usr/bin/env bash
while pgrep -f "run.mjs start-plain" >/dev/null; do sleep 2; done
./batch.sh /root/ft/E 8825 subagent-front permit-killed subagent-killed 'error-*-prompt' ask-answer-summary thread-tell ordered-finished ordered-reason dead-then-answered 'real-*' > /root/ft/E.log 2>&1
./batch.sh /root/ft/F 8826 --at-once 20 'crowd-*' > /root/ft/F.log 2>&1
./batch.sh /root/ft/G 8827 --at-once 1 fleet-restart fleet-restart-quick > /root/ft/G.log 2>&1
