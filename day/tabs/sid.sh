ls -t ${2:-/srv/day/home}/.claude/projects/*-$1/*.jsonl | head -1 | xargs basename | sed 's/.jsonl//'
