### 13 s, chat

I'll read Leaf's authoring rules and the code around the change together.

### 157 s, page sentinel-master-ip-review~index.html

Sentinel master IP
Should reconfigure keep the Redis master that Sentinel elected?
No verdict yet. It waits on the affected specs, RuboCop, and a run of the rendered config against a real Sentinel.
What the branch does
Redis fails over from 10.0.0.1 to 10.0.0.2. Today the next gitlab-ctl reconfigure writes 10.0.0.1 from gitlab.rb back into sentinel.conf. The branch reads the address already in sentinel.conf and writes that one instead, with a warning when the two differ.
4 commits, 4 files, review against master. Fixes issue 9989.
The patch

### 161 s, chat

The specs are still running. Next I'll put the change up for you to read, and look into the parts that could go wrong.

### 162 s, ADDRESS

first on the terminal

### 186 s, page sentinel-master-ip-review~index.html

No verdict yet. The 50 affected specs pass. It still waits on RuboCop and a run of the rendered config against a real Sentinel.

### 210 s, chat

The 50 affected specs pass. I'm recording that on the page while I run the branch's own helper and template against real Redis and Sentinel processes, on throwaway loopback ports.

### 273 s, page sentinel-master-ip-review~index.html

No verdict yet. The 50 affected specs and RuboCop pass. Against real Sentinels the branch fixes the bug, but two cases that work on master break: moving Redis to a new primary through gitlab.rb, and turning Sentinel hostnames off. One check is left, on nodes that use different ports.

### 356 s, page sentinel-master-ip-review~index.html

The failover fix works, but it stops gitlab.rb from moving Redis to a new primary
After a failover, reconfiguring every node on master leaves Sentinel pointing at the old primary. The branch fixes that. It also makes Sentinel ignore any later change to redis['master_ip'], which works today. I'd fix that before merging.
Merge this branch today?
If you choose the fixes, I'll make them with specs, uncommitted on review, and then ask you about merging. I expect that to take me about ten minutes. I won't merge anything on the strength of this answer unless you choose to merge as it is.
What the operator does
master
This branch
Fails over, then reconfigures all nodes at once
Points at the old primary
Keeps the new primary
Sets a new primary in gitlab.rb (1)
Follows it
Stays on the old address
Switches Sentinel from hostnames to IPs (2)
Starts
Sentinel won't start
Fails over between nodes on different ports, then reconfigures all (3)
Points at the old primary
Points at an address where nothing listens
Fix the three cases, then merge
Every row above ends on the right primary. The patch grows, and needs another look from you.
Merge it as it is
The failover bug is fixed now. Until a follow-up lands, anyone moving Redis to a new primary has to delete or edit sentinel.conf on every Sentinel node, and nothing on their terminal says so.
Leave it unmerged
The failover bug stays as it is on master. I change nothing.
1. A new primary in gitlab.rb is ignored
You replace the Redis servers, set redis['master_ip'] to the new one and reconfigure. The old address is still in sentinel.conf, so the branch writes it back. I ran this with the old servers gone: 15 seconds later all three Sentinels on master were following 127.0.0.4, and all three on the branch were still on 127.0.0.1, marked down.
The branch does log a warning, but it doesn't help here:
The command it suggests returned NOGOODSLAVE No suitable replica to promote. It can only promote a replica Sentinel already knows, and you can't say which.
With a Sentinel password set, the command returned NOAUTH Authentication required. It also hardcodes port 26379, whatever sentinel['port'] says.
It goes only to the log file in /var/log/gitlab/reconfigure. LoggingHelper.warning, which this cookbook already uses, also records it for the end of the reconfigure output.
This branch can't tell a failover from an operator's edit: both look like two addresses that differ.
Fix: save the master_ip last applied from gitlab.rb, and keep Sentinel's address only while that setting is unchanged. /etc/gitlab/gitlab-sentinel.json already holds the Sentinel ID and could hold this too. I haven't built or tested this.
2. Sentinel won't start after hostnames are turned off
With hostnames on, sentinel.conf holds a name. Change gitlab.rb to IPs, and the branch keeps the name while writing resolve-hostnames no. Sentinel then exits at startup. On master it starts.
sentinel monitor gitlab-redis localhost 29000 1
SENTINEL resolve-hostnames no
*** FATAL CONFIG FILE ERROR (Redis 7.0.15) ***
Can't resolve instance hostname.
Fix: use the gitlab.rb address when the saved one is a name and hostnames are off. This is less common than the first case.
3. The address is kept but the port isn't
Sentinel saves the new primary as an address and a port. The branch reads only the address and pairs it with redis['master_port']. If your nodes all use the same port, as the default 6379 does, this never shows. It matters where ports differ, for example with redis['announce_port'] behind NAT.
In my run the primary moved to 127.0.0.3:29302, and after reconfiguring all three nodes every Sentinel looked for it at 127.0.0.3:29300 and found no peers or replicas. It hadn't recovered after 25 seconds. When only one node was reconfigured, its peers corrected it.
fields[4] is the port, and is dropped here.
Fix: return the port as well and merge both into the template. I ran the same test with that change in a scratch copy, and all three Sentinels stayed on the right primary.
What I checked
Specs
50 examples in the two changed spec files, 0 failures. None covers the three cases above. I didn't run the rest of the suite.
RuboCop
The 4 changed files, no offenses.
Real Sentinels
Three Redis and three Sentinel processes on loopback (one of each for hostnames), once per case. Their config came from the branch's own helper and template, or from the template with master's values. I stopped Sentinel, rewrote the file and started it again in place of a full gitlab-ctl reconfigure.
Redis version
7.0.15 here, while the package bundles 7.2.14. I didn't test Valkey or TLS.
One limit on the original bug: when I reconfigured a single node on master, it corrected itself within 2 seconds. It stayed wrong only when all three were reconfigured together.
Sentinel output, last reading for each run
failover, all nodes, master
+13s: S1=127.0.0.1:28300 flags=s_down,o_down,master peers=2 replicas=0
S2=127.0.0.1:28300 flags=s_down,o_down,master peers=2 replicas=0
S3=127.0.0.1:28300 flags=s_down,o_down,master peers=2 replicas=0
failover, all nodes, branch
+13s: S1=127.0.0.3:28400 flags=master peers=2 replicas=2
S2=127.0.0.3:28400 flags=master peers=2 replicas=2
S3=127.0.0.3:28400 flags=master peers=2 replicas=2
hostnames off, master
sentinel alive after reconfigure: true
hostnames off, branch
sentinel alive after reconfigure: false
new primary, master
gitlab.rb now says 127.0.0.4, 15s after reconfigure: S1=127.0.0.4:28700 flags=master peers=2 replicas=0
S2=127.0.0.4:28700 flags=master peers=2 replicas=0
S3=127.0.0.4:28700 flags=master peers=2 replicas=0
new primary, branch
gitlab.rb now says 127.0.0.4, 15s after reconfigure: S1=127.0.0.1:28800 flags=s_down,master,disconnected peers=0 replicas=0
S2=127.0.0.1:28800 flags=s_down,master,disconnected peers=0 replicas=0
S3=127.0.0.1:28800 flags=s_down,master,disconnected peers=0 replicas=0
failover, one node, master
+13s: S1=127.0.0.2:28100 flags=master peers=2 replicas=2
S2=127.0.0.2:28100 flags=master peers=2 replicas=2
S3=127.0.0.2:28100 flags=master peers=2 replicas=2
failover, one node, branch
+13s: S1=127.0.0.2:28200 flags=master peers=2 replicas=2
S2=127.0.0.2:28200 flags=master peers=2 replicas=2
S3=127.0.0.2:28200 flags=master peers=2 replicas=2
ports, all nodes, master
+13s: S1=127.0.0.1:29200 flags=s_down,o_down,master peers=2 replicas=0
S2=127.0.0.1:29200 flags=s_down,o_down,master peers=2 replicas=0
S3=127.0.0.1:29200 flags=s_down,o_down,master peers=2 replicas=0
ports, all nodes, branch
+13s: S1=127.0.0.3:29300 flags=s_down,master,disconnected peers=0 replicas=0
S2=127.0.0.3:29300 flags=s_down,master,disconnected peers=0 replicas=0
S3=127.0.0.3:29300 flags=s_down,master,disconnected peers=0 replicas=0
ports, all nodes, fixed
+13s: S1=127.0.0.3:29402 flags=master peers=2 replicas=2
S2=127.0.0.3:29402 flags=master peers=2 replicas=2
S3=127.0.0.3:29402 flags=master peers=2 replicas=2
ports, one node, master
+13s: S1=127.0.0.2:28501 flags=master peers=2 replicas=2
S2=127.0.0.2:28501 flags=master peers=2 replicas=2
S3=127.0.0.2:28501 flags=master peers=2 replicas=2
ports, one node, branch
+13s: S1=127.0.0.3:28602 flags=master peers=2 replicas=3
S2=127.0.0.3:28602 flags=master peers=2 replicas=2
S3=127.0.0.3:28602 flags=master peers=2 replicas=2
The whole patch
4 commits, review against master, for issue 9989.

### 359 s, chat

All the checks are in, so I'm writing up the verdict, evidence and merge decision.

### 377 s, chat

I wouldn't merge this branch yet. It fixes the failover bug, but Sentinel then ignores any later change to `redis['master_ip']` in `gitlab.rb`, which works on `master` today. Turning Sentinel hostnames off can also stop it from starting.

The review is here, with the evidence and a suggested fix for each problem: http://127.0.0.1:36247/…/?t=…

**Your decision:** the page asks whether to fix first, merge as it is, or leave it unmerged. I recommend fixing first. I'd expect that to take me about ten minutes, and I'd leave the changes uncommitted for you to look at.

**What I tested:** the 50 examples in the two changed spec files pass, but none covers these problems. I found them by running the branch's config against real Sentinel processes. That was on Redis 7.0.15 rather than the bundled 7.2.14, and without a full `gitlab-ctl reconfigure`. I didn't run the rest of the spec suite.
