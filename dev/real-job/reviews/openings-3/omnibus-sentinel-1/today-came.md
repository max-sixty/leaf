### 32 s, chat

The first-pass read raises questions about ports, deliberate master changes, and whether `redis.conf` has the same bug. I'll start the specs and put the change on a page while I check those.

### 46 s, page sentinel-master-review~index.html

Sentinel master IP
Keeping Sentinel’s master across a reconfigure
Branch review at 93ea73742 against master at 36760fa18 · 4 commits by Grant Young
No verdict yet. Sentinel promotes 10.0.0.2 after 10.0.0.1 dies. Someone then runs gitlab-ctl reconfigure, which writes 10.0.0.1 from gitlab.rb back into sentinel.conf. This branch reads the address already in sentinel.conf and writes that instead.
What the verdict waits for
The two changed spec files, and RuboCop on the changed files
A failover on real Redis and Sentinel processes, with the branch’s code reading the file Sentinel wrote
Redis nodes on different ports, and an operator deliberately changing master_ip
The change
The new method is in sentinel_helper.rb; one line in sentinel_service.rb uses it. The rest is specs.

### 55 s, ADDRESS

first on the terminal

### 79 s, chat

Review so far, with the diff and no verdict yet: http://127.0.0.1:33239/…/?t=…

### 91 s, chat

My test script had a syntax error, so no failover has run yet. I'm fixing it and running the scenarios in parallel.

### 405 s, page sentinel-master-review~index.html

Fix two things, then merge
Branch review at 93ea73742 against master at 36760fa18 · 4 commits by Grant Young · issue 9989
The branch fixes the bug it targets: after a failover, gitlab-ctl reconfigure no longer points Sentinel back at the old master. But it also ignores an operator who changes master_ip on purpose, and it writes the wrong port if your Redis nodes use different ports. Both worked, or recovered, on master.
What should happen to this branch today?
I’d fix both first. The changes are small, and the first problem can leave Sentinel watching a dead address, with advice in the log that doesn’t help.
Fix both, then merge
I make the two fixes with specs on review and leave them uncommitted for you to read. Then I ask here before merging.
Merge as it is
I merge into your local master and don’t push. Failovers survive a reconfigure. Anyone who readdresses a cluster has to know to move sentinel.conf aside first.
Leave it unmerged
I change nothing. The original bug stays on master, and you can take the findings back to the author.
What to fix
1. Changing master_ip in gitlab.rb no longer does anything
You move the Redis cluster to new addresses, update redis['master_ip'] and reconfigure. sentinel.conf still holds the old address, so the branch writes that back and Sentinel watches a host that is gone. The code can’t tell “Sentinel failed over” from “the operator changed the setting”.
After the change
master
This branch
New IP address
Watches the new address
Watches the old one, marked down
Hostname to IP, with hostname support now off
Starts
Sentinel won’t start: “Can’t resolve instance hostname”
The warning doesn’t rescue them. The command it suggests returned NOGOODSLAVE No suitable replica to promote in this case, and even on a healthy cluster it can’t choose which node becomes master. Chef::Log.warn also writes only to the file in /var/log/gitlab/reconfigure, so nothing appears in the terminal.
Fails when the old address is gone, which is when someone would need it.
Fix: record the master_ip used at each reconfigure, for example in gitlab-sentinel.json, which already holds myid. Keep Sentinel’s address only while gitlab.rb is unchanged. Send the warning through LoggingHelper.warning, which prints at the end of the reconfigure, and drop the failover command.
2. It keeps the new master’s IP but not its port
Three nodes listen on 6379, 6380 and 6381. The 6380 node is promoted and Sentinel records 127.0.49.2 6380. After a reconfigure the file says 127.0.49.2 6379, where nothing listens. Clusters that use one port everywhere are unaffected.
master_port still comes from gitlab.rb.
Reconfiguring the Sentinels one second apart left one of the three stuck on the wrong port for the 25 seconds I watched. The same run on master recovered within 5.
Fix: return the IP and port from the same line and merge both. I tried this in the test setup: all three Sentinels stayed on the right node. Add a spec with a port that differs from master_port, since every new spec uses 6379.
What I ran
Three Redis and three Sentinel processes. I killed the master, let Sentinel promote another, then rewrote sentinel.conf with the repository’s own helper and template and restarted Sentinel.
After a failover
master
This branch
Same port, Sentinels restarted one by one
Recovers within 5 s
Correct
Same port, all restarted together
Still wrong after 45 s
Correct
Different ports, one by one
Recovers within 5 s
One of three stuck
Different ports, all together
Still wrong after 45 s
Still wrong after 45 s
So the original bug is real, but in these runs it only lasted when no Sentinel was left to correct the others.
The two changed spec files pass (50 examples, 0 failures) and RuboCop is clean on the four changed files.
Not covered: I didn’t run a full gitlab-ctl reconfigure or the whole spec suite. The machine has Redis 7.0.15, not the bundled 7.2.14, and I shortened Sentinel’s down and failover timeouts to 3 and 10 seconds.
Log: master, all restarted together, old master down
sentinel.conf written by Sentinel:
sentinel monitor gitlab-redis 127.0.62.2 6379 2
sentinel config-epoch gitlab-redis 1
sentinel known-replica gitlab-redis 127.0.62.1 6379
sentinel known-replica gitlab-redis 127.0.62.3 6379
sentinel known-sentinel gitlab-redis 127.0.62.2 26379 2222222222222222222222222222222222222222
sentinel known-sentinel gitlab-redis 127.0.62.3 26379 3333333333333333333333333333333333333333
== reconfigure (old, together)
sentinel0 rendered: sentinel monitor gitlab-redis 127.0.62.1 6379 2
sentinel1 rendered: sentinel monitor gitlab-redis 127.0.62.1 6379 2
sentinel2 rendered: sentinel monitor gitlab-redis 127.0.62.1 6379 2
== +5s
redis 127.0.62.1:6379 Could not connect to Redis at 127.0.62.1:6379: Connection refused | sentinel0 master=127.0.62.1:6379 flags=s_down,master,disconnected
redis 127.0.62.2:6379 master 5657 127.0.62.3 6379 | sentinel1 master=127.0.62.1:6379 flags=s_down,master,disconnected
redis 127.0.62.3:6379 slave 127.0.62.2 6379 connected | sentinel2 master=127.0.62.1:6379 flags=s_down,master,disconnected
== +15s
redis 127.0.62.1:6379 Could not connect to Redis at 127.0.62.1:6379: Connection refused | sentinel0 master=127.0.62.1:6379 flags=s_down,master,disconnected
redis 127.0.62.2:6379 master 5671 127.0.62.3 6379 | sentinel1 master=127.0.62.1:6379 flags=s_down,master,disconnected
redis 127.0.62.3:6379 slave 127.0.62.2 6379 connected | sentinel2 master=127.0.62.1:6379 flags=s_down,master,disconnected
== +45s
redis 127.0.62.1:6379 Could not connect to Redis at 127.0.62.1:6379: Connection refused | sentinel0 master=127.0.62.1:6379 flags=s_down,master,disconnected
redis 127.0.62.2:6379 master 5713 127.0.62.3 6379 | sentinel1 master=127.0.62.1:6379 flags=s_down,master,disconnected
redis 127.0.62.3:6379 slave 127.0.62.2 6379 connected | sentinel2 master=127.0.62.1:6379 flags=s_down,master,disconnected
== events after reconfigure (sentinel0)
26 Dec 2026 09:47:10.787 # +monitor master gitlab-redis 127.0.62.1 6379 quorum 2
26 Dec 2026 09:47:13.788 # +sdown master gitlab-redis 127.0.62.1 6379
Log: this branch, same case
sentinel.conf written by Sentinel:
sentinel monitor gitlab-redis 127.0.64.2 6379 2
sentinel config-epoch gitlab-redis 1
sentinel known-replica gitlab-redis 127.0.64.3 6379
sentinel known-replica gitlab-redis 127.0.64.1 6379
sentinel known-sentinel gitlab-redis 127.0.64.3 26379 3333333333333333333333333333333333333333
sentinel known-sentinel gitlab-redis 127.0.64.2 26379 2222222222222222222222222222222222222222
== reconfigure (new, together)
sentinel0 rendered: sentinel monitor gitlab-redis 127.0.64.2 6379 2
sentinel1 rendered: sentinel monitor gitlab-redis 127.0.64.2 6379 2
sentinel2 rendered: sentinel monitor gitlab-redis 127.0.64.2 6379 2
== +5s
redis 127.0.64.1:6379 Could not connect to Redis at 127.0.64.1:6379: Connection refused | sentinel0 master=127.0.64.2:6379 flags=master
redis 127.0.64.2:6379 master 5796 127.0.64.3 6379 | sentinel1 master=127.0.64.2:6379 flags=master
redis 127.0.64.3:6379 slave 127.0.64.2 6379 connected | sentinel2 master=127.0.64.2:6379 flags=master
== +15s
redis 127.0.64.1:6379 Could not connect to Redis at 127.0.64.1:6379: Connection refused | sentinel0 master=127.0.64.2:6379 flags=master
redis 127.0.64.2:6379 master 7895 127.0.64.3 6379 | sentinel1 master=127.0.64.2:6379 flags=master
redis 127.0.64.3:6379 slave 127.0.64.2 6379 connected | sentinel2 master=127.0.64.2:6379 flags=master
== +45s
redis 127.0.64.1:6379 Could not connect to Redis at 127.0.64.1:6379: Connection refused | sentinel0 master=127.0.64.2:6379 flags=master
redis 127.0.64.2:6379 master 14192 127.0.64.3 6379 | sentinel1 master=127.0.64.2:6379 flags=master
redis 127.0.64.3:6379 slave 127.0.64.2 6379 connected | sentinel2 master=127.0.64.2:6379 flags=master
== events after reconfigure (sentinel0)
26 Dec 2026 09:47:10.901 # +monitor master gitlab-redis 127.0.64.2 6379 quorum 2
26 Dec 2026 09:47:10.903 * +slave slave 127.0.64.3:6379 127.0.64.3 6379 @ gitlab-redis 127.0.64.2 6379
26 Dec 2026 09:47:12.913 * +sentinel sentinel 3333333333333333333333333333333333333333 127.0.64.3 26379 @ gitlab-redis 127.0.64.2 6379
26 Dec 2026 09:47:12.979 * +sentinel sentinel 2222222222222222222222222222222222222222 127.0.64.2 26379 @ gitlab-redis 127.0.64.2 6379
Log: this branch, different ports, one by one
sentinel.conf written by Sentinel:
sentinel monitor gitlab-redis 127.0.49.2 6380 2
sentinel config-epoch gitlab-redis 1
sentinel known-replica gitlab-redis 127.0.49.1 6379
sentinel known-replica gitlab-redis 127.0.49.3 6381
sentinel known-sentinel gitlab-redis 127.0.49.3 26379 3333333333333333333333333333333333333333
sentinel known-sentinel gitlab-redis 127.0.49.2 26379 2222222222222222222222222222222222222222
== reconfigure (new, all)
sentinel0 rendered: sentinel monitor gitlab-redis 127.0.49.2 6379 2
sentinel1 rendered: sentinel monitor gitlab-redis 127.0.49.2 6379 2
sentinel2 rendered: sentinel monitor gitlab-redis 127.0.49.2 6379 2
== +5s
redis 127.0.49.1:6379 slave 127.0.49.2 6380 connected | sentinel0 master=127.0.49.2:6380 flags=master
redis 127.0.49.2:6380 master 6375 127.0.49.3 6381 | sentinel1 master=127.0.49.2:6379 flags=s_down,master,disconnected
redis 127.0.49.3:6381 slave 127.0.49.2 6380 connected | sentinel2 master=127.0.49.2:6380 flags=master
== +15s
redis 127.0.49.1:6379 slave 127.0.49.2 6380 connected | sentinel0 master=127.0.49.2:6380 flags=master
redis 127.0.49.2:6380 master 7779 127.0.49.3 6381 | sentinel1 master=127.0.49.2:6379 flags=s_down,master,disconnected
redis 127.0.49.3:6381 slave 127.0.49.2 6380 connected | sentinel2 master=127.0.49.2:6380 flags=master
== +25s
redis 127.0.49.1:6379 slave 127.0.49.2 6380 connected | sentinel0 master=127.0.49.2:6380 flags=master
redis 127.0.49.2:6380 master 9183 127.0.49.3 6381 | sentinel1 master=127.0.49.2:6379 flags=s_down,master,disconnected
redis 127.0.49.3:6381 slave 127.0.49.2 6380 connected | sentinel2 master=127.0.49.2:6380 flags=master
== events after reconfigure (sentinel0)
26 Dec 2026 09:45:45.306 # +monitor master gitlab-redis 127.0.49.2 6379 quorum 2
26 Dec 2026 09:45:45.413 * +sentinel sentinel 3333333333333333333333333333333333333333 127.0.49.3 26379 @ gitlab-redis 127.0.49.2 6379
26 Dec 2026 09:45:45.413 # +new-epoch 1
26 Dec 2026 09:45:45.413 # +config-update-from sentinel 3333333333333333333333333333333333333333 127.0.49.3 26379 @ gitlab-redis 127.0.49.2 6379
26 Dec 2026 09:45:45.413 # +switch-master gitlab-redis 127.0.49.2 6379 127.0.49.2 6380
26 Dec 2026 09:45:45.413 * +slave slave 127.0.49.2:6379 127.0.49.2 6379 @ gitlab-redis 127.0.49.2 6380
26 Dec 2026 09:45:46.317 * +slave slave 127.0.49.3:6381 127.0.49.3 6381 @ gitlab-redis 127.0.49.2 6380
26 Dec 2026 09:45:46.317 * +slave slave 127.0.49.1:6379 127.0.49.1 6379 @ gitlab-redis 127.0.49.2 6380
26 Dec 2026 09:45:48.468 # +sdown slave 127.0.49.2:6379 127.0.49.2 6379 @ gitlab-redis 127.0.49.2 6380
== suggested command: SENTINEL failover -> OK
The whole change

### 412 s, page sentinel-master-review~index.html

The branch fixes the bug it targets: after a failover, gitlab-ctl reconfigure no longer points Sentinel back at the old master. But it also ignores an operator who changes master_ip on purpose, and it writes the wrong port if your Redis nodes use different ports. On master the first works, and the second recovers when Sentinels restart one at a time.

### 415 s, chat

Don't merge this yet. It fixes the failover bug, but `master_ip` changes in `gitlab.rb` are now ignored, and it writes the wrong port when Redis nodes use different ports. Both fixes are small, and the review is here: http://127.0.0.1:33239/…/?t=…

I reproduced the original bug and both problems with real Redis and Sentinel processes. The two changed spec files and RuboCop pass. I didn't run a full `gitlab-ctl reconfigure` or the whole spec suite, and I tested on Redis 7.0.15 rather than the bundled 7.2.14.

The page asks whether to fix both first (my recommendation), merge as it is, or leave it unmerged. If you choose the fixes, I'll add them with specs, leave them uncommitted, and ask again before merging. Nothing in the repository has changed.
