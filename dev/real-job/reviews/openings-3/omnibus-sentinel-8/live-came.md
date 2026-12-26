### 32 s, page sentinel-master-ip-review~index.html

Sentinel master IP
Should the Sentinel master IP change be merged?
No verdict yet. The review is running. Each fault appears here once it has been shown, and the verdict follows.
review against master: 4 commits, 37 lines of cookbook code changed, 142 lines of specs added.
What the change sets out to do
Your gitlab.rb names 1.1.1.1 as the Redis master. That machine fails, Sentinel promotes 2.2.2.2 and writes the new address into its own sentinel.conf. Later someone runs gitlab-ctl reconfigure on a Sentinel node.
master
This branch
Address written to sentinel.conf
1.1.1.1, from gitlab.rb
2.2.2.2, kept from the existing file
If the file is missing or can't be parsed
1.1.1.1
1.1.1.1
If the two addresses differ
Nothing is said
A warning in the Chef log
The diff
The new method live_master_ip comes first, then the one line that uses it, then the specs.

### 38 s, page sentinel-master-ip-review~index.html

review against master: 4 commits, 36 lines of cookbook code added and 1 removed, 142 lines of specs added.

### 40 s, ADDRESS

first on the terminal

### 43 s, chat

The review is still running, so there's no verdict yet. The page is up with what the change does and its full diff: http://127.0.0.1:43315/…/?t=…

I'll add each fault there as it's confirmed, then the verdict on whether to merge. You don't need to do anything until then.

### 392 s, page sentinel-master-ip-review~index.html

No verdict yet; the review is still running. It has shown four faults so far. The two serious ones: correcting the master address in gitlab.rb stops working, and a false failover is still possible, by a route already on master.
Faults found so far
Correcting the master address in gitlab.rb stops working high
You set redis['master_ip'] to the wrong address, run reconfigure, notice, correct it and run reconfigure again. The wrong address stays. Once sentinel.conf exists its address always wins, even if no failover ever happened and the address only came from an earlier gitlab.rb.
Wrong 127.0.0.9, corrected to 127.0.0.1
Address after the second render
127.0.0.1
127.0.0.9, which Sentinel reports as s_down,o_down,master,disconnected
The warning tells the administrator to run SENTINEL failover. In this state that command fails with NOGOODSLAVE No suitable replica to promote.
The first matching line is trusted, whoever wrote it.This is the command that fails here.
Shown with the branch’s helper and template and redis-sentinel 7.0.15.
Reconfigure can still cause a false failover, through redis.conf high already on master
After a failover, 7102 is the master and 7101 its replica. Reconfigure on 7102 writes replicaof with the old master’s address back into its redis.conf and restarts Redis. Each node is then a replica of the other. Sentinel, still correctly pointing at 7102, fails over to 7101:
+switch-master gitlab-redis 127.0.0.1 7102 127.0.0.1 7101
The branch doesn’t touch this code, so it fixes only part of the problem it describes. It applies where redis['master'] is false and redis['ha'] is false, its default.
if node['redis'].key?('ha')
if node['redis']['ha']
node.default['redis']['start_down'] = true
node.default['redis']['set_replicaof'] = false
else
node.default['redis']['start_down'] = false
node.default['redis']['set_replicaof'] = true unless node['redis']['master']
end
end
In redis/resources/service.rb. This turns on the replicaof line at redis.conf.erb:450.
Simulated with real Redis and Sentinel 7.0.15 and a hand-written equivalent redis.conf, not a full reconfigure.
Switching the master from a hostname to an IP stops Sentinel starting medium
You replace localhost with 127.0.0.1 and turn hostnames off. The branch keeps the hostname from the old file, but writes resolve-hostnames no from gitlab.rb. Sentinel then refuses its own configuration. With the same input, master’s file starts and answers PONG.
sentinel monitor gitlab-redis localhost 7002 1
FATAL CONFIG FILE ERROR ... Can't resolve instance hostname.
Only the address comes from the old file. The hostname setting is still taken from gitlab.rb.
The master’s port is not kept medium
Sentinel fails over from port 7001 to 7002 and records it. The next render writes 7001 again, and nothing is logged when only the port differs. This affects only clusters whose Redis nodes use different ports.
after the failover sentinel monitor gitlab-redis 127.0.0.1 7002 1
after the render sentinel monitor gitlab-redis 127.0.0.1 7001 1
The cause is the same line, sentinel_service.rb:75, which merges master_ip alone.
The whole diff

### 426 s, page sentinel-master-ip-review~index.html

Not yet. The main case works: after a failover, reconfigure keeps the master that Sentinel chose. But the branch also makes Sentinel ignore a deliberate change of address in gitlab.rb, which works on master today.
What should happen to this branch?
Say gitlab.rb names 1.1.1.1 as the Redis master. It fails, Sentinel promotes 2.2.2.2 and records that in sentinel.conf. Then someone runs gitlab-ctl reconfigure.
When reconfigure runs
With the fixes
After that failover
Back to 1.1.1.1
Keeps 2.2.2.2
Keeps 2.2.2.2
After you correct the address
Applied
Ignored
Applied
After you replace a hostname with an IP
Sentinel starts
Sentinel won’t start
Sentinel starts
After a failover to another port
Port goes back
Port goes back
Port kept
On a promoted Redis replica
Can cause a false failover
Can cause a false failover
Only if you include redis.conf
If you pick a fix, I’ll make it with specs and leave it uncommitted on review. If you merge as it is, the merge is yours to do and I change nothing.
Merge it as it is
Failovers survive reconfigure today. Administrators who correct an address would have to delete sentinel.conf first. That workaround comes from reading the code; it needs testing and documenting.
Fix the three sentinel.conf faults, then merge
Covers the address, hostname and port. The redis.conf fault stays for a follow-up, so the merge request and changelog should say this covers only sentinel.conf.
Fix redis.conf here too, then merge
Closes the second route to a false failover in the same change. It also changes the Redis cookbook, so there is more to review and test before you can merge.
The four faults that matter
Which address should win when gitlab.rb and Sentinel disagree?
This settles how I fix it. It doesn’t matter if you merge the branch as it is.
Sentinel’s, unless an override is set
An edit to gitlab.rb alone still does nothing. The administrator must know about a new, documented override.
gitlab.rb’s if it was edited, otherwise Sentinel’s
Corrections work as they do today, and failovers survive. Reconfigure has to record the last address it applied. This also fixes the hostname case that was reproduced.
Smaller points: the warning and the specs
The new warning uses Chef::Log.warn (sentinel_helper.rb:50), which goes only to /var/log/gitlab/reconfigure/. LoggingHelper.warning would also print it at the end of reconfigure. Found by reading.
Its suggested command assumes port 26379 and ignores custom port, TLS and password settings. SENTINEL failover also lets Sentinel choose the replica, so it can’t move to a particular one. Found by reading.
No spec covers any of the four faults. The “same master IP” and “configured master” contexts share a setup and could be combined.
What was and wasn’t checked
The two changed spec files pass (50 examples), Rubocop is clean on the gitlab-ee cookbook and both specs, and the branch merges into master without conflicts.
Not run: a full gitlab-ctl reconfigure on an installed package, the full spec suite, or CI.
Not tried: the bundled Redis 7.2.14, Valkey or TLS. The tests used Redis 7.0.15.
Not tried: several Sentinels together. Peers may correct a stale address, which could soften the port fault.
Not read: the linked issue, 9989.

### 434 s, page sentinel-master-ip-review~index.html

Fixed only if redis.conf is included
You get the kept address after a failover now. Administrators who correct an address would have to delete sentinel.conf first. That workaround comes from reading the code; it needs testing and documenting.

### 438 s, chat

The review is finished, and I recommend not merging yet: http://127.0.0.1:43315/…/?t=…

After a failover the branch does keep Sentinel's chosen master, but it also makes Sentinel ignore a corrected `redis['master_ip']` in `gitlab.rb`, which works on `master` today. The page shows that fault and three others with their evidence.

It asks you two things: what to do with the branch, and which address should win when `gitlab.rb` and Sentinel disagree. If you pick a fix, I'll make it with specs and leave it uncommitted on `review`.

The changed specs pass and the faults were reproduced with real Redis and Sentinel 7.0.15. Nobody has run a full `gitlab-ctl reconfigure` on an installed package, or tried the bundled Redis 7.2.14 or several Sentinels together.
