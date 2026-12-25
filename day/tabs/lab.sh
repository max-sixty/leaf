# lab.sh <new|old> <source page> <fresh name>: a fresh page with that content and no Claude; prints its url
. /srv/day/bin/env.sh; H=/srv/day/lab-$1; S=/srv/day/lab/src/$2; Q=$H/.local/state/leaf/pages/$3; L=$(ls -d $H/.claude/plugins/cache/leaf/leaf/*/); cd /tmp
pk=$(python3 -c "import json;print(' '.join('--package '+p for p in json.load(open('$S/layer.json')).get('packages',[])))")
[ -d $Q ] || { pe $L/bin/leaf page init $pk $Q >/dev/null 2>$H/err; cp $S/index.html $Q/; cp -r $S/page $Q/ 2>/dev/null; }
pe $L/bin/leaf server start --lifetime persistent $Q 2>>$H/err | python3 -c "import json,sys;print(json.load(sys.stdin)['url'])"
