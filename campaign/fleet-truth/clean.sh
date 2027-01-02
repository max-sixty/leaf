#!/usr/bin/env bash
# clean.sh LAB...: end every process a lab started, known by the state home it runs with.
for lab; do for p in /proc/[0-9]*; do grep -qz "^XDG_STATE_HOME=$lab/state$" "$p/environ" 2>/dev/null && kill -9 "${p#/proc/}" 2>/dev/null; done; done; true
