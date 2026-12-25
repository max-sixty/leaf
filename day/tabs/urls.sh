. /srv/day/bin/env.sh; [ -n "$1" ] && H=$1; [ "$2" = nb ] && NOBUN=1
L=$(ls -td $H/.claude/plugins/cache/leaf/leaf/*/ | head -1); cd /tmp; pe $L/bin/leaf page list | python3 -c "
import json,sys
for p in json.load(sys.stdin)['pages']: print(p['page'].split('/')[-1],p.get('url'),p.get('session_alive'),p.get('questions'),p.get('threads'))"
