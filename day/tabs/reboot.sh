# reboot.sh <home> <window>: every process of that person at once, the browser included
H=$1; W=$2; P=""
for p in /proc/[0-9]*; do n=${p#/proc/}; [ "$n" = $$ ] && continue
 if tr '\0' '\n' <$p/environ 2>/dev/null | grep -qx "HOME=$H" || tr '\0' ' ' <$p/cmdline 2>/dev/null | grep -qE "profile-$W( |/)|serve.py $W |profile-$W\$"; then P="$P $n"; fi; done
kill -9 $P 2>/dev/null; date -u +%T.%3N; echo "ended $(echo $P | wc -w) processes"
