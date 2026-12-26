### 17 s, chat

The shell had moved to the plugin directory, so I'm rerunning these from the repo.

### 112 s, chat

The spec run is still going. I'll run cleaner failover experiments at the same time: distinct addresses, with master's behaviour and the branch's compared side by side.

### 443 s, page sentinel-review~index.html

Sentinel fix review
Branch review against master: 4 commits, 37 lines of cookbook code, 142 of specs
The failover fix works, but it also makes Sentinel ignore a new master_ip
Redis fails over from A to B, then someone runs gitlab-ctl reconfigure. Today that points Sentinel back at A, which is now a replica. With this branch Sentinel stays on B. I confirmed both against a real Sentinel.
The cost: once sentinel.conf exists, editing redis['master_ip'] in gitlab.rb does nothing. The warning that says so recommends a command that fails when the old primary is gone.
Merge this branch today?
I'd correct the warning and carry the port first. Both are small, and an operator will meet that warning in the middle of moving Redis. If you choose a fix, I'll make it with specs on this branch and leave it uncommitted for you to check. The merge itself stays with you.
Merge it as it is
Reconfigure after a failover is fixed. An operator who moves Redis to new addresses finds Sentinel still on the old one, with a warning whose command returns an error.
Fix the warning and the port, then merge
Editing master_ip still has no effect, but the warning gives steps that work and appears in the summary at the end of reconfigure. The port is kept along with the address.
Make gitlab.rb changes count, then merge
Also remember the last master_ip applied, so an edit takes effect and a failover is still preserved. This adds saved state on every Sentinel node and needs a fresh review, so it may miss today.
What happened when I ran it
Local Redis 7.0.15. A is the original primary, B the one Sentinel promoted.
Case
On master
With this branch
Failover, then reconfigure; one Sentinel
Broken. Sentinel names A, a replica, then marks it down and cannot recover
Fixed. Stays on B
Same, one of three Sentinels reconfigured
Starts on A; the other two correct it within 2 s
Good. Starts on B
Redis moved, master_ip edited; one Sentinel
Works. Follows the edit
Regression. Stays on the dead address
B listens on a different port from A; one Sentinel
Broken. Names A, a replica
Still broken. B's address with A's port, where nothing listens
B's own redis.conf re-rendered; three Sentinels
PROMOTED_MASTER
PROMOTED_BRANCH
The project's own checks pass: 50 Sentinel examples, 61 neighbouring Redis and Sentinel examples, and rubocop on the changed files. I did not run the full suite, build a package, or run a real gitlab-ctl reconfigure. The runs above call the branch's own method and restart Sentinel with the sentinel monitor line it produces.
Findings
1. A new master_ip is ignored, and the suggested command fails
Fix before merging. You replace the Redis hosts, set master_ip to the new primary and reconfigure. The old address in sentinel.conf wins every time. Reconfigure also drops the replicas Sentinel knew about, so the command in the warning has nothing to promote:
$ redis-cli SENTINEL failover gitlab-redis
NOGOODSLAVE No suitable replica to promote
Even with healthy replicas, that command lets Sentinel choose the new primary; it cannot select the one in gitlab.rb. It also assumes port 26379 and no password. With sentinel['password'] set it returned NOAUTH Authentication required.
What the warning should say: stop Sentinel on every Sentinel node, remove sentinel.conf, reconfigure, and start Sentinel. All of them must stop first, because a running one would pass the old address back. I confirmed that the branch uses gitlab.rb once the file is gone; I have not tried the whole procedure on a cluster.
The same resource uses LoggingHelper.warning for its restart notice, which is repeated at the end of reconfigure. This one only scrolls past in the log.
Fails when the old primary is gone, and cannot target a chosen node.
2. The address is kept but the port is not
Worth fixing in the same edit. sentinel.conf records the primary's address and port together. The branch takes only the address and pairs it with master_port from gitlab.rb. If B uses another port, Sentinel watches an address where nothing listens. Running peers corrected this within 2 s in my three-Sentinel run, so it bites only when none are up to do so. Most installs use 6379 everywhere and never see it.
Merge master_port here too, from the next field of the same line.
3. Reconfiguring the promoted Redis node is still disruptive
Not caused by this branch, and no reason to hold it. By default, reconfigure on B rewrites redis.conf with replicaof pointing at A, from the same stale master_ip, and restarts Redis. PROMOTED_TEXT The branch's comment that it “prevents reconfigure from triggering false failovers” is therefore true only for sentinel.conf. This deserves its own issue. The code is in files/gitlab-cookbooks/redis/resources/service.rb, lines 47–55.
The whole patch

### 502 s, page sentinel-review~index.html

Outage. No primary for about 30 s, then back to A
Same outage. Not touched by this change
Not caused by this branch, and no reason to hold it. By default, reconfigure on B rewrites redis.conf with replicaof pointing at A, from the same stale master_ip, and restarts Redis. I reproduced the effect by restarting B that way under GitLab's default Sentinel timings: both nodes were replicas for about 30 s, so writes would fail, and then Sentinel promoted A again. It was the same with and without the branch. The branch's comment that it “prevents reconfigure from triggering false failovers” is therefore true only for sentinel.conf. This deserves its own issue. The code is in files/gitlab-cookbooks/redis/resources/service.rb, lines 47–55.

### 522 s, page sentinel-review~index.html

Branch review against master: 4 commits, 36 added lines of cookbook code and 142 of specs
Redis fails over from A to B, then someone runs gitlab-ctl reconfigure. Today that points Sentinel back at A, which is now a replica. With this branch Sentinel stays on B. I confirmed both against a real Sentinel. In a three-Sentinel setup, the two you have not reconfigured already correct the mistake within seconds, so the fix matters most when they cannot.

### 524 s, ADDRESS

first on the terminal

### 526 s, chat

I wouldn't merge this branch today without a small fix first. The review is ready: http://127.0.0.1:41845/…/?t=…

The failover fix works against a real Sentinel. But once `sentinel.conf` exists, a new `master_ip` in `gitlab.rb` is ignored, and the command the warning suggests fails if the old primary is gone.

The related specs and rubocop pass. I didn't run the full suite, build a package or run a real `gitlab-ctl reconfigure`.

The page asks whether to merge as is, fix the warning and port first (my recommendation), or make `gitlab.rb` changes take effect. If you pick a fix, I'll make it with specs and leave it uncommitted. I haven't changed any code in the repo.
