### 12 s, chat

I'll start the review in the background and build the page with the change in the meantime.

### 34 s, page sentinel-review~index.html

Sentinel master IP fix
omnibus-gitlab, branch review against master: 4 commits, 4 files, +178 −1
Should the Sentinel master IP fix be merged?
No verdict yet. The review is running. Each fault will appear here once it has been shown to be real, and the merge question follows with the verdict.
What the change sets out to do
Your Redis primary 1.1.1.1 dies and Sentinel promotes 2.2.2.2, recording that in its own sentinel.conf. Later someone runs gitlab-ctl reconfigure on a Sentinel node. The file is rendered from a template, so its monitor line is written again:
Monitor line after reconfigure
Sentinel then watches
master
sentinel monitor gitlab-redis 1.1.1.1 6379 1
the old primary, from gitlab.rb
This branch
sentinel monitor gitlab-redis 2.2.2.2 6379 1
the promoted primary, read back from the existing file
This is what the change intends, taken from its code and commit messages. The IPs are illustrative.
The change
A new method, live_master_ip, reads the IP from the existing file, and one line in sentinel_service.rb passes it to the template. The rest is specs.

### 45 s, ADDRESS

first on the terminal

### 47 s, chat

The change is up at http://127.0.0.1:45677/…/?t=…

There's no verdict yet: the review is still running. I'll add each fault to the page as it's confirmed, then the verdict and the merge question. You don't need to do anything until then.

### 303 s, page sentinel-review~index.html

No verdict yet. The review is running. One serious fault is confirmed so far: correcting the primary's address in gitlab.rb stops working. The merge question follows with the verdict.
Faults found so far
Correcting redis['master_ip'] in gitlab.rb no longer does anything high, regression
You set a wrong primary address on the first reconfigure, or later move the Redis primary to a new address. You correct gitlab.rb and reconfigure. Sentinel goes on monitoring the dead address, on this and every later reconfigure, because the address in an existing sentinel.conf always wins. The code can't tell a failover from an operator's edit.
The reviewer rendered the real helper and template and ran a real redis-sentinel 7.0.15, configured first with a dead 127.0.0.9, then corrected to a live 127.0.0.2:
After the correction
Sentinel's flags for the primary
Configured IP rendered, as on master
This branch, still on 127.0.0.9
s_down,o_down,master,disconnected
This branch, after the command its warning advises
NOGOODSLAVE No suitable replica to promote
diff --git a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
--- a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
+++ b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
@@ -28,0 +43,15 @@
+ fields = line.split
+ return redis['master_ip'] if fields.length The file's IP is taken here whenever it is present. Nothing checks whether gitlab.rb has changed since.
The advised command lets Sentinel choose a replica. It can't be given an address, and it hardcodes the port and omits host, password and TLS.
Suggested fix: record the last configured master_ip and port, for example in gitlab-sentinel.json, and keep the live value only while gitlab.rb is unchanged. At the least, make the warning give a procedure that works: SENTINEL REMOVE then MONITOR with the per-master settings, or stop Sentinel, remove sentinel.conf and reconfigure.

### 319 s, page sentinel-review~index.html

No verdict yet. The review is running. Three faults are confirmed so far, the most serious being that correcting the primary's address in gitlab.rb stops working. The merge question follows with the verdict.
The live IP is kept but its port is not medium, high if you are affected
Your Redis nodes use different ports, or sit behind NAT or Docker with redis['announce_port']. After a failover, reconfigure joins the new primary's IP to the old primary's port, and nothing listens there. Setups with one port everywhere are unaffected.
With real Redis 7.0.15, primary 127.0.0.1:7001 and replica 127.0.0.2:7002:
Moment
Monitor line
After the failover, written by Sentinel
sentinel monitor gitlab-redis 127.0.0.2 7002 1
After reconfigure on this branch
sentinel monitor gitlab-redis 127.0.0.2 7001 1
Sentinel then reported the primary down with no replicas, and in the reviewer's single-Sentinel run it did not recover alone. On master the address was stale but still a real node.
diff --git a/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb b/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb
--- a/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb
+++ b/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb
@@ -75 +75 @@
- redis: new_resource.redis_configuration.to_hash,
+ redis: new_resource.redis_configuration.to_hash.merge('master_ip' => sentinel_helper.live_master_ip),
Only master_ip is replaced. The template still takes master_port from gitlab.rb.
Suggested fix: return IP and port together from the monitor line, merge both, and add a spec with a different port.
Switching from hostnames back to IPs stops Sentinel from starting medium, regression
sentinel.conf names the primary by hostname. You turn hostnames off, set master_ip to an IP and reconfigure. The branch restores the hostname from the file while the template writes SENTINEL resolve-hostnames no, so Sentinel exits:
sentinel monitor gitlab-redis localhost 7001 1
Can't resolve instance hostname.
Rendered as on master, the same change starts and answers PONG. Reconfiguring again doesn't help, because the file still holds the hostname.
@@ -28,0 +46,2 @@
+ ip = fields[3]
+ return redis['master_ip'] if ip.nil? || ip.empty?
Accepts a hostname without checking use_hostnames.
Suggested fix: the fix for the first fault covers this. Otherwise, fall back to gitlab.rb when the live value is not an IP and use_hostnames is no.

### 323 s, chat

The page now shows three confirmed faults, and the review is still running: http://127.0.0.1:45677/…/?t=…

The most serious is that correcting `redis['master_ip']` in `gitlab.rb` no longer has any effect once `sentinel.conf` exists. I'd hold off merging until the verdict is in; the merge question will appear on the page with it.

### 672 s, page sentinel-review~index.html

No verdict yet. The review is running. Four faults are confirmed so far. The two serious ones: correcting the primary's address in gitlab.rb stops working, and reconfigure on a promoted Redis node still causes the false failover, as it does on master. The merge question follows with the verdict.
Reconfigure on the promoted Redis node still causes the false failover high, already on master
Sentinel has promoted node2 and you run gitlab-ctl reconfigure there, with the default redis['ha'] = false. The branch fixes sentinel.conf only. The Redis cookbook still writes replicaof with the address from gitlab.rb and restarts Redis, so node2 becomes a replica of node1 while node1 is a replica of node2.
The reviewer reproduced it with this branch on three Redis 7.0.15 nodes and three Sentinels, quorum 2, GitLab's default timeouts:
After reconfigure on node2
State
5 s and 30 s
node1 and node2 replicate each other; no primary, all links down
about 37 s
an unwanted failover, node2 → node1, ends the outage
Rendering as on master gave the same sequence, so this is not a regression. The Sentinel config came from the real helper and template; the replicaof line was written by hand to match the cookbook's logic.
redis/resources/service.rb: the configured role decides, whatever Sentinel has done since.
redis/templates/default/redis.conf.erb
Suggested fix: derive the role and replicaof in redis.conf from the live state too. If that is a follow-up, narrow the comment that says the change “prevents reconfigure from triggering false failovers”, and keep issue 9989 open for this part. The reviewer could not read the issue, so its scope needs checking.

### 676 s, chat

A fourth fault is now on the page: http://127.0.0.1:45677/…/?t=…

Running reconfigure on the Redis node Sentinel has just promoted still causes a false failover, with about 37 seconds without a primary. `master` does this too, so it isn't a regression, but the branch doesn't fully deliver the fix it describes. The review is still running, and the verdict and merge question are still to come.

### 814 s, page sentinel-review~index.html

Not yet. The branch keeps Sentinel on the promoted primary across gitlab-ctl reconfigure, as intended, when every Redis node uses one port and gitlab.rb hasn't changed. But it breaks three things that work on master, and doesn't fully stop the false failover it was written for.
Merge it now, or fix it first?
I recommend fixing the three regressions first. After that, a changed gitlab.rb would win, and otherwise the address and port Sentinel recorded would stay.
When you run reconfigure after…
Merge as it is
Fix the three
Fix all four
correcting master_ip in gitlab.rb
ignored
applied
applied
a failover between nodes on different ports
wrong port, primary down
right port
right port
switching from hostnames to IPs
Sentinel won't start
starts
starts
a failover, on the promoted Redis node
about 37 s with no primary
the same, as on master
stays primary
The two “fix” columns are what the fixes are meant to do; nothing is written yet. If you pick a fix, I'll make it on review with specs, leave it uncommitted, and ask here again before merging. If you pick merging, I'll merge review into your local master and not push.
Merge it as it is
Anyone whose sentinel.conf exists loses the ability to correct the primary's address through gitlab.rb.
Fix the three regressions first
The outage on the promoted node stays as it is on master. It becomes a follow-up, and issue 9989, which this branch closes, should stay open unless it covers only sentinel.conf.
Fix all four first
Also changes how the Redis cookbook picks a node's role. That is a larger, riskier change, reaching nodes this branch doesn't touch, and is less likely to be ready today.
The IPs are illustrative. In the reviewer's three-Sentinel run, a Sentinel reset as on master learned the right primary from its peers about 2 seconds after restarting. So in a healthy cluster with several Sentinels, this branch gains little.
The four faults
The live IP is kept but its port is not medium, high if you are affected, regression
Three small faults, from reading the code
The new warning uses Chef::Log.warn, where the same resource uses LoggingHelper.warning. It is missing from the summary at the end of reconfigure and easy to overlook.
gitlab.rb.template doesn't say that master_ip is now only the initial value for Sentinel.
Two spec contexts, “configured master” and “same master IP”, use the same setup and could be merged. No spec covers a changed master_ip, a different port or hostnames.
What was checked, and what wasn't
The three Sentinel spec files pass (53 examples), as does redis_spec.rb (58). Rubocop is clean on the four changed files.
master is still at the merge base, so there is nothing to conflict with.
Not checked: a real gitlab-ctl reconfigure on an installed package; the bundled Redis 7.2.14 and Valkey 7.2.11 (the runs used Redis 7.0.15); TLS setups; the text of issue 9989; CI results; the full spec suite.

### 823 s, chat

The review is finished, and my recommendation is **don't merge yet**: http://127.0.0.1:45677/…/?t=…

The branch breaks three things that work on `master`. The worst is that correcting the primary's address in `gitlab.rb` no longer has any effect. The page asks whether to merge as it is, fix those three first (my recommendation), or also fix the outage that `master` already has. Pick one there and I'll start; I haven't changed any code.

The faults were reproduced with real Redis and Sentinel 7.0.15. Not tested: a real `gitlab-ctl reconfigure` on an installed package, the bundled Redis and Valkey versions, or TLS setups. CI results and the text of issue 9989 weren't checked either.
