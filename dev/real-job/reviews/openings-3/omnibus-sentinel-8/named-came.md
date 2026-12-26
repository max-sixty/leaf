### 133 s, page sentinel-review~index.html

Sentinel fix review
Should the Sentinel primary-IP fix be merged?
Branch review against master: 4 commits, 4 files, 35 lines of helper code, 1 changed line in the resource, the rest specs
No verdict yet. The change is below to read while I test it.
What the change sets out to do
Your Redis primary dies and Sentinel promotes a replica. Later someone runs gitlab-ctl reconfigure. On master, that rewrites sentinel.conf with redis['master_ip'] from gitlab.rb, which still names the old primary. On this branch, reconfigure first reads the address Sentinel saved in sentinel.conf and keeps it, logging a warning when the two differ.
What the verdict waits for
The Sentinel specs: the helper file passes (18 examples); the recipe file is still to run.
A real Redis and Sentinel failover, then the rendered config from each branch.
Cases the specs leave out: moving Redis to a new address on purpose, nodes on different ports, and hostnames.
The change

### 139 s, ADDRESS

first on the terminal

### 178 s, chat

Reviewing in the open: the change is at http://127.0.0.1:42057/…/?t=…, no verdict yet. Now running the specs and a real failover.

### 399 s, page sentinel-review~index.html

The Sentinel fix works, but correct three things before merging
Branch review against master: 4 commits, 4 files
Merge the branch today, or fix it first?
After a failover, gitlab-ctl reconfigure on master points Sentinel back at the old primary. The branch stops that. In exchange, gitlab.rb can no longer move Sentinel to a new primary, and the warning it logs gives a command that doesn't do it either. I ran each case with real Redis and Sentinel processes:
Case, all three Sentinels reconfigured together
master
This branch
After a failover
All three watch the old primary for the 30 s I watched, and start a failover
All three stay on the real primary
You move Redis to new addresses and update gitlab.rb
All three follow
All three stay on the dead address
After a failover to a node on a different port
Wrong primary
Right address, wrong port: primary seen as down
You switch from hostnames to IPs (one Sentinel)
Starts
Sentinel won't start
I recommend fixing first: the edits are small and confined to one method, and the failures hit people already in the middle of Redis maintenance. If you pick that, I'll make the three fixes with specs and leave them uncommitted for you. The other two picks start no work, and you do any merge.
Merge as it is
The failover bug is fixed now. Until a follow-up, anyone in the last three rows has to find the cause themselves. Deleting sentinel.conf before reconfigure gets them out of the second and fourth.
Fix the three problems, then merge
Keeps the failover fix, keeps the port with the address, falls back to gitlab.rb when hostnames are off, and makes the warning say how to move Redis.
Leave it unmerged
Reconfigure after a failover keeps resetting Sentinel, as today.
What to fix
1. A planned move is ignored, and the warning gives the wrong command
You retire the old Redis nodes, set redis['master_ip'] to the new one and reconfigure. The branch can't tell this from a failover, so the saved address wins every time. The warning suggests SENTINEL failover, which only promotes a replica Sentinel already knows and takes no address. In my run it answered:
NOGOODSLAVE No suitable replica to promote
The command also assumes port 26379 and no Sentinel password. Fix: have the warning say that, to move to a new primary, you delete sentinel.conf on every Sentinel node and reconfigure. The code already falls back to gitlab.rb when that file is missing.
diff --git a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
--- a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
+++ b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
@@ -28,0 +49,8 @@
+ if ip != redis['master_ip']
+ Chef::Log.warn(
+ "SentinelHelper#live_master_ip: sentinel.conf reports master as #{ip}, " \
+ "which differs from redis['master_ip'] (#{redis['master_ip']}) in gitlab.rb. " \
+ "Using #{ip} from sentinel.conf. To deliberately change the primary, " \
+ "run: redis-cli -p 26379 SENTINEL failover #{redis['master_name']}"
+ )
+ end
Cannot select the address in gitlab.rb.
2. The address is kept but the port isn't
Sentinel saves the primary's address and port together. The branch takes the address and still uses redis['master_port']. With nodes on 6379, 6380 and 6381, Sentinel saved 127.0.74.3 6381 and reconfigure wrote 127.0.74.3 6379. This only affects setups where the nodes' ports (or announced ports) differ. Reconfiguring one node at a time, two Sentinels recovered and one was still wrong after 25 s. Fix: return both fields from the same line.
diff --git a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
--- a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
+++ b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
@@ -28,0 +43,4 @@
+ fields = line.split
+ return redis['master_ip'] if fields.length fields[4], the port, is dropped.
3. Turning hostnames off can stop Sentinel starting
With hostnames on, sentinel.conf holds a hostname. Change gitlab.rb to IPs and reconfigure, and the branch writes the old hostname beside resolve-hostnames no. Sentinel then exits:
*** FATAL CONFIG FILE ERROR (Redis 7.0.15) ***
>>> 'sentinel monitor gitlab-redis localhost 6379 2'
Can't resolve instance hostname.
I wrote the saved hostname line by hand for this test. Fix: use the gitlab.rb address when use_hostnames is no and the saved value isn't an IP.
What I ran
Sentinel specs: all 50 pass (18 helper, 32 recipe). The new recipe spec fails when the resource change is removed, so it does guard the fix. I didn't run the rest of the suite.
Rubocop: clean on the four files.
Failovers: three Redis and three Sentinel processes on one machine, with this repository's helper and template producing sentinel.conf. A script did the writing and restarting, not Chef. It used Redis 7.0.15; the package ships 7.2.14.
Smaller points
On master the damage depends on timing. When I reconfigured Sentinels a second apart, or only one, each was back on the real primary within about a second. It lasted only when all three restarted together.
The planned move is timing-dependent on master too: one at a time, the Sentinels went back to the old address for a few seconds before settling on the new one.
The warning uses Chef::Log.warn, so it scrolls past mid-run. LoggingHelper.warning, used in sentinel_service.rb, also records it for the end of reconfigure. After a failover it repeats on every run until gitlab.rb is updated.
No spec covers a changed port, a hostname, or a deliberate change of master_ip.
Older than this change, from reading only: redis.conf.erb line 450 can still write replicaof with the gitlab.rb address, so a Redis node may have the same reset problem after a failover.
Sentinel's own log: all three reconfigured together after a failover
master, where the real primary was 127.0.71.3:
[start] ["127.0.71.1:6379", "127.0.71.1:6379", "127.0.71.1:6379"]
[together-master] failover: Sentinels now say ["127.0.71.3:6379", "127.0.71.3:6379", "127.0.71.3:6379"]
sentinel monitor gitlab-redis 127.0.71.1 6379 2
[together-master] t+0.0s sentinels=["127.0.71.1:6379", "127.0.71.1:6379", "127.0.71.1:6379"] roles=["slave", "slave", "master"]
s1 14:44:29.497 # +sdown master gitlab-redis 127.0.71.1 6379
s1 14:44:29.564 # +odown master gitlab-redis 127.0.71.1 6379 #quorum 3/2
s2 14:44:29.451 # +sdown master gitlab-redis 127.0.71.1 6379
s2 14:44:29.522 # +odown master gitlab-redis 127.0.71.1 6379 #quorum 2/2
s2 14:44:29.522 # +try-failover master gitlab-redis 127.0.71.1 6379
s3 14:44:29.421 # +sdown master gitlab-redis 127.0.71.1 6379
s3 14:44:30.543 # +odown master gitlab-redis 127.0.71.1 6379 #quorum 3/2
This branch, where the real primary was 127.0.72.2:
[start] ["127.0.72.1:6379", "127.0.72.1:6379", "127.0.72.1:6379"]
[together-review] failover: Sentinels now say ["127.0.72.2:6379", "127.0.72.2:6379", "127.0.72.2:6379"]
sentinel monitor gitlab-redis 127.0.72.2 6379 2
[together-review] t+0.0s sentinels=["127.0.72.2:6379", "127.0.72.2:6379", "127.0.72.2:6379"] roles=["slave", "master", "slave"]
The whole change

### 408 s, page sentinel-review~index.html



### 413 s, chat

The review is finished: the branch fixes the failover bug, but I'd correct three things before you merge: http://127.0.0.1:42057/…/?t=…

The main problem is that changing `redis['master_ip']` in `gitlab.rb` no longer moves Sentinel to a new primary, and the command in the new warning doesn't do it either. The other two are narrower: one affects nodes on different ports, the other switching from hostnames to IPs.

The page asks whether to merge as is, fix first or hold. If you pick fixing, I'll make the changes with specs and leave them uncommitted.

All 50 Sentinel specs pass, but I didn't run the rest of the suite. I tested failovers with real Redis and Sentinel processes, but on one machine, with a script standing in for Chef and Redis 7.0.15 rather than the 7.2.14 you ship. I haven't changed any code in the repository.
