#!/bin/bash
# gather1.sh <outdir> <viewport> <source>: from the worktree under test
export OUT=$1 NAME=$(basename "$3" .html)
dev/leaf-dev probe "$3" --browser firefox --viewport $2 --journey $(dirname "$0")/gather.mjs 2>/dev/null | jq -c "{p:\"$NAME\", r:.result, f:(.failed|tostring|.[0:300])}"
