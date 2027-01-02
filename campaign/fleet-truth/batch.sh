#!/usr/bin/env bash
# batch.sh LAB PORT NAME...: one lab, its lives, then its judgement.
export LAB=$1 MODEL_PORT=$2 LAB_TMUX=ft-$(basename "$1"); shift 2
cd "$(dirname "$0")" && timeout 1700 node run.mjs "$@"; node judge.mjs "$LAB"
