# eng.sh <new|old> <seed> <seconds>
printf "V='$1'; SEED=$2; SECS=$3\nexec(open('/srv/day/bin/engine.py').read())\n" > /tmp/eng-$2.py; /srv/day/bin/bgw lab /tmp/eng-$2.py
