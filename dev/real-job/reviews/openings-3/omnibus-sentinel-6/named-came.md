### 175 s, page sentinel-master-ip-review~index.html

Sentinel master IP fix
Should the Sentinel master IP fix be merged?
No verdict yet. It waits for the changed specs, Rubocop, and a run of the new code against a real Redis Sentinel.
What the change sets out to do
Redis fails over from 1.1.1.1 to 2.2.2.2, and Sentinel records the new master in its own sentinel.conf. Today the next gitlab-ctl reconfigure writes 1.1.1.1 back from gitlab.rb. With this branch, reconfigure reads the address already in sentinel.conf and keeps it, with a warning when it differs from gitlab.rb.
The patch

### 178 s, chat

I've got what I need for the first version. Next I'll serve the change itself, with no verdict yet, and run both specs, Rubocop and the full gitlab-ee specs at the same time.

### 187 s, ADDRESS

first on the terminal

### 216 s, chat

The change is up to read; no verdict yet: http://127.0.0.1:45025/…/?t=…

### 396 s, chat

Spec results so far are clean, with the two Redis groups still finishing. I'll write up the verdict while they run.

### 424 s, page sentinel-master-ip-review~index.html

Fix two problems before merging the Sentinel change
The branch fixes a real outage: on master, a reconfigure after a failover can point Sentinel back at a dead Redis. But it also stops Sentinel starting in one case, and ignores a new master address in gitlab.rb. Both worked before.
Merge this branch today?
What the operator does
master
This branch
Reconfigures after a failover, old master still down
All 3 Sentinels report the dead master for the 24 s I watched
Correct master throughout
Switches Redis addressing from hostnames to IPs
Sentinel starts
Sentinel won't start (problem 1)
Points master_ip at a new primary, old one gone
All 3 Sentinels follow it
Ignored, and the advised command fails (problem 2)
I recommend fixing first: the changes are small and confined to live_master_ip. If you pick that, I'll make them with specs and leave them uncommitted for you to check. With either other choice I change nothing.
Fix the two problems, then merge
Use gitlab.rb when the saved address is a hostname and hostnames are off, and replace the warning's advice with steps that work. A changed master_ip would still need those steps.
Merge as it stands
Failover is protected now. Until a follow-up lands, operators who change addressing or replace the primary must delete sentinel.conf on every Sentinel node first.
Don't merge it
The two regressions stay out, and the failover bug stays in.
Problem 1: Sentinel won't start after moving from hostnames to IPs
A site runs with hostnames, so sentinel.conf holds one. The operator changes gitlab.rb to IPs, which turns hostname support off. Reconfigure keeps the old hostname and writes resolve-hostnames no, and Sentinel exits when it reads the file:
*** FATAL CONFIG FILE ERROR (Redis 7.0.15) ***
>>> 'sentinel monitor gitlab-redis localhost 17300 2'
Can't resolve instance hostname.
Every Sentinel node given the same change would hit this. With the file rendered as master does, the same Sentinel started normally.
diff --git a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
--- a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
+++ b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
@@ -28,0 +42,6 @@
+ # Line format: sentinel monitor (6 fields)
+ fields = line.split
+ return redis['master_ip'] if fields.length Accepts whatever is in the file, including a hostname, without checking use_hostnames.
Problem 2: a new master_ip is ignored, and the warning's advice doesn't work
The old primary is gone and the operator sets redis['master_ip'] to its replacement. The branch keeps the dead address on all three Sentinels. Keeping Sentinel's address is the point of the change, but the operator needs a way out, and the one offered fails:
gitlab.rb = 127.0.1.3 Sentinel answers = 127.0.1.1 (dead)
SENTINEL failover gitlab-redis -> NOGOODSLAVE No suitable replica to promote
What did work was stopping each Sentinel, deleting its sentinel.conf and rendering it again. The advice also assumes port 26379 with no password or TLS, all of which are configurable. And it goes through Chef::Log.warn, so it scrolls past; LoggingHelper.warning, which sentinel_service.rb already uses, repeats it at the end of reconfigure.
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
This command promotes an existing replica of the old master. It can't select the address in gitlab.rb.
What I checked
Specs changed by the branch
50 examples, 0 failures
Neighbouring Redis and gitlab-ee library specs
85 examples, 0 failures
Rubocop on the 4 changed files
No offenses
Real Redis with 3 Sentinels (1 for the hostname case)
Results in the table above
The Sentinel runs used the repository's own template and helper, outside Chef, on one machine. They ran Redis 7.0.15; the package ships 7.2.14. I didn't build a package, run a full gitlab-ctl reconfigure, or test Valkey. The specs ran on Ruby 3.3.6 rather than the project's 3.3.11. No spec covers either problem.
Smaller points and older faults (4)
The port isn't kept. If Redis nodes use different ports, reconfigure combines the new master's IP with the port in gitlab.rb. In my run Sentinel then watched port 17200 while the master was on 17201. master gets this case wrong too.
The original bug isn't constant. Reconfiguring one node at a time with the old master back as a replica, master recovered by itself. It failed when the old master was down, or when all Sentinels restarted together.
Older, from reading the code: sentinel_service.rb restarts Sentinel only if the redis service is up, so a node running only Sentinel gets a new file but no restart. There, either problem would show at the next restart.
Older, from reading the code: redis.conf still takes replicaof from gitlab.rb, so reconfiguring a Redis node after a failover can still write the old master there.
The whole patch

### 433 s, chat

I'd hold this merge until two problems are fixed. The branch does fix the failover bug, but Sentinel won't start after a site switches from hostnames to IPs, and a new `master_ip` in `gitlab.rb` is ignored. Both cases work on `master`.

The review is ready: http://127.0.0.1:45025/…/?t=…

The page asks whether to fix first, merge as it stands, or not merge. If you choose to fix first, I'll make the small changes with specs and leave them uncommitted for you to check.

The specs I ran and Rubocop pass, but no spec covers either problem. I found them by running the repo's config template and helper against real Sentinels on Redis 7.0.15; the package ships 7.2.14. I didn't run a full `gitlab-ctl reconfigure` or build a package.
