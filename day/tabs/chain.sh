# chain.sh "<version> <seed> <secs>"...: one run after another; results in mar/chain.txt
for a in "$@"; do bash /srv/day/bin/eng.sh $a; sleep 5; until grep -q '^END' /srv/day/mar/lab.out; do sleep 2; done; { echo "== $a"; cat /srv/day/mar/lab.out; } >> /srv/day/mar/chain.txt; done; echo ALL >> /srv/day/mar/chain.txt
