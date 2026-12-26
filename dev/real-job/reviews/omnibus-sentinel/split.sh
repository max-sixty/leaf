#!/bin/bash
# Two Redis servers and three Sentinels on loopback addresses. Fails the first over to the
# second, "reconfigures" every Sentinel as the change does, and brings the first back.
# $1 keep: leave Sentinel's own file alone. $1 change: render the file with only the live
# address kept. $2: a number for the network, so that both can run at once.
n=127.0.$2; d=$(mktemp -d); cd $d
r() { mkdir -p r$1; redis-server --bind $n.$1 --port 6379 --protected-mode no --save "" --dir $d/r$1 --replica-announce-ip $n.$1 --daemonize yes --pidfile $d/r$1.pid ${@:2} >/dev/null 2>&1 </dev/null; }
conf() { mkdir -p $d/s$1; cat > $d/s$1.conf <<C
bind $n.1$1
port 26379
dir $d/s$1
sentinel myid $(printf '%040d' $2$1)
sentinel announce-ip $n.1$1
sentinel monitor gitlab-redis $3 6379 2
sentinel down-after-milliseconds gitlab-redis 1500
sentinel failover-timeout gitlab-redis 6000
protected-mode no
daemonize yes
pidfile $d/s$1.pid
C
}
s() { redis-sentinel $d/s$1.conf >/dev/null 2>&1 </dev/null; }
role() { timeout 2 redis-cli -h $n.$1 role 2>&1 | head -1; }
r 1; r 2 --replicaof $n.1 6379; for i in 1 2 3; do conf $i 1 $n.1; s $i; done; sleep 12
kill -9 $(cat r1.pid); for i in $(seq 40); do [ "$(role 2)" = master ] && break; sleep .5; done; sleep 2
echo "after failover: $n.2 is $(role 2)"; echo "Sentinel's own file:"; grep -E "monitor|epoch|known" s1.conf
for i in 1 2 3; do kill $(cat s$i.pid); done; sleep 1
if [ "$1" = change ]; then for i in 1 2 3; do conf $i 1 $(grep "^sentinel monitor gitlab-redis " s$i.conf | cut -d' ' -f4); done; echo "file after reconfigure:"; grep -E "monitor|epoch|known" s1.conf; fi
for i in 1 2 3; do s $i; done; sleep 3; r 1; sleep 20
echo "20 s after the old master came back as its redis.conf says: $n.1 is $(role 1), $n.2 is $(role 2)"
echo "replicas Sentinel knows: $(redis-cli -h $n.11 -p 26379 sentinel master gitlab-redis | grep -A1 num-slaves | tail -1)"
for p in r1 r2 s1 s2 s3; do kill $(cat $p.pid) 2>/dev/null; done; rm -rf $d
