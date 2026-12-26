#!/usr/bin/env bash
# Two claims of the reviews, tried on real Redis and Sentinel, after a failover from A to B.
#   replay.sh master|review NET   both servers and all Sentinels reconfigured, one port
#   replay.sh stagger SECONDS NET different ports, Sentinels reconfigured SECONDS apart
# NET is a number from 2 to 250 that no other run is using; each takes under a minute.

if [ "$1" = stagger ]; then
  N=$3 PA=7001 PB=7002
else
  N=$2 PA=7000 PB=7000
fi
A=127.0.$N.1; B=127.0.$N.2; D=$(mktemp -d); mkdir -p "$D"/{a,b,s1,s2,s3}
trap 'rm -rf "$D"' EXIT
red(){ # dir ip port [replicaof ip port]
 redis-server --bind $2 --port $3 --dir $D/$1 --save "" --daemonize yes --pidfile $D/$1/pid --replica-announce-ip $2 ${4:+--replicaof $4 $5} >/dev/null; }
sconf(){ printf "bind 127.0.$N.1$1\nport 26379\ndir $D/s$1\ndaemonize yes\npidfile $D/s$1/pid\nsentinel announce-ip 127.0.$N.1$1\nsentinel monitor m $2 $3 2\nsentinel down-after-milliseconds m 3000\nsentinel failover-timeout m 10000\n" > $D/s$1/s.conf; }
sen(){ redis-sentinel $D/s$1/s.conf >/dev/null; }
kl(){ kill $(cat $D/$1/pid); while kill -0 $(cat $D/$1/pid 2>/dev/null) 2>/dev/null; do sleep .05; done; }
show(){ for i in 1 2 3; do redis-cli -h 127.0.$N.1$i -p 26379 sentinel master m | paste -sd' ' | grep -oE "ip [0-9.]+|port [0-9]+|flags [a-z_,]+|num-slaves [0-9]+|num-other-sentinels [0-9]+" | paste -sd' '; done; }
up(){ red a $A $PA; red b $B $PB $A $PA; for i in 1 2 3; do sconf $i $A $PA; sen $i; done; sleep 5
 kl a; for t in $(seq 60); do redis-cli -h 127.0.$N.11 -p 26379 sentinel get-master-addr-by-name m | grep -q "$B" && break; sleep .5; done
 red a $A $PA; sleep 13; echo "after failover: A $(redis-cli -h $A -p $PA role | head -1) B $(redis-cli -h $B -p $PB role | head -1)"; }
down(){ for x in a b s1 s2 s3; do kill $(cat $D/$x/pid) 2>/dev/null; done; }
up
if [ "$1" = stagger ]; then
  # The branch writes B's address with A's port.
  for i in 1 2 3; do kl s$i; sconf $i $B 7001; sen $i; sleep "$2"; done
else
  # redis.conf follows gitlab.rb on both sides: B is told again that it is a replica of A.
  [ "$1" = master ] && M=$A || M=$B
  kl a; red a $A $PA; kl b; red b $B $PB $A $PA
  for i in 1 2 3; do kl s$i; sconf $i $M 7000; sen $i; done
fi
sleep 21
echo "then: A $(redis-cli -h $A -p $PA role | head -1) B $(redis-cli -h $B -p $PB role | head -1)"
show; down; sleep 1
