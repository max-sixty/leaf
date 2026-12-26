### 12 s, chat

I'll read the surrounding code and Leaf's authoring references together.

### 269 s, chat

The fix shows a real benefit when all Sentinels are reconfigured together, and my "stale Sentinel" worry didn't hold up, because it corrects itself in about a second. Now the other four.

### 434 s, page sentinel-review~index.html

Sentinel fix review
Branch review against master · 4 commits by Grant Young · for issue 9989, Sentinel reset to the old primary on reconfigure
Don’t merge yet: the fix works, but it stops master_ip edits from taking effect
After a failover, gitlab-ctl reconfigure no longer points Sentinel back at the old primary. But if you later move Redis and update master_ip in gitlab.rb, Sentinel keeps watching the old address. On master that edit works.
What should happen to this branch today?
I ran the branch’s real helper and template against live Redis clusters, each with three Redis nodes and three Sentinels:
What happens, then reconfigure
master
This branch
With my fix
Failover, then all Sentinels reconfigured together (the reported bug)
Broken. All watch the old primary, with no recovery in the 22 s I watched
Works
Works
Redis moves to new addresses and master_ip is updated
Works
Broken. All watch the dead address
Works
Hostnames turned off, master_ip changed to an IP
Works
Broken. Sentinel won’t start
Works
Failover to a node on a different port
Broken. Old primary
Broken. New address, old port
Works
If you pick either of the changes, I’ll make it on this branch with specs and leave it uncommitted for you to review. I won’t merge or push anything.
Merge as it is breaks master_ip edits
Ends the reported bug now. Anyone moving Redis has to find out for themselves that they must delete sentinel.conf on each Sentinel first.
Correct the warning, then merge one message edits still ignored
The edit is still ignored, but the log says how to apply it: delete sentinel.conf and reconfigure. A reasonable choice if the bug fix has to ship today. The hostname and port failures stay.
Fix the precedence, then merge about 20 lines plus specs
Sentinel’s record wins after a failover, and gitlab.rb wins when someone has edited it. This needs another review from you and Grant Young.
What to fix
1. Blocker: an edited master_ip is ignored
The new method uses the address in sentinel.conf whenever the file has one. It can’t tell “Sentinel failed over” from “the operator changed gitlab.rb”; both just look like two different addresses.
Whatever address this line holds is used. Nothing checks whether master_ip was just edited.
Test output: Redis moved from .1 to .4
This branch:
[ 5.4s] --- operator sets master_ip=r4, reconfigures all
[ 5.4s] s1 rendered: sentinel monitor gitlab-redis 127.0.10.1 7379 2 (gitlab.rb master_ip=127.0.10.4)
[ 5.4s] s2 rendered: sentinel monitor gitlab-redis 127.0.10.1 7379 2 (gitlab.rb master_ip=127.0.10.4)
[ 5.4s] s3 rendered: sentinel monitor gitlab-redis 127.0.10.1 7379 2 (gitlab.rb master_ip=127.0.10.4)
[ 17.7s] FINAL s1->1:7379 s2->1:7379 s3->1:7379 | r1 down, r2 down, r3 down
s1: 32388:X 26 Dec 2026 09:53:23.902 # +sdown master gitlab-redis 127.0.10.1 7379
s2: 32389:X 26 Dec 2026 09:53:23.997 # +sdown master gitlab-redis 127.0.10.1 7379
s3: 32394:X 26 Dec 2026 09:53:23.918 # +sdown master gitlab-redis 127.0.10.1 7379
[ 17.7s] SENTINEL failover (the command the warning recommends): NOGOODSLAVE No suitable replica to promote
master:
[ 5.3s] --- operator sets master_ip=r4, reconfigures all
[ 5.3s] s1 rendered: sentinel monitor gitlab-redis 127.0.9.4 7379 2 (gitlab.rb master_ip=127.0.9.4)
[ 5.3s] s2 rendered: sentinel monitor gitlab-redis 127.0.9.4 7379 2 (gitlab.rb master_ip=127.0.9.4)
[ 5.3s] s3 rendered: sentinel monitor gitlab-redis 127.0.9.4 7379 2 (gitlab.rb master_ip=127.0.9.4)
[ 17.6s] FINAL s1->4:7379 s2->4:7379 s3->4:7379 | r1 down, r2 down, r3 down
2. The warning recommends a command that doesn’t help
It says to run SENTINEL failover to change the primary. In the moved-Redis test that returned NOGOODSLAVE No suitable replica to promote. Even on a healthy cluster, Sentinel picks the replica, not the operator. The command also assumes port 26379 and no Sentinel password or TLS, all of which are configurable.
Asks Sentinel to promote a replica it already knows. It cannot name a target, and the port is fixed at 26379.
The message also appears on every reconfigure for as long as the primary differs from gitlab.rb, which is normal after a failover. It uses Chef::Log.warn, so it scrolls past mid-run; the neighbouring “pending restart” notice uses LoggingHelper.warning.
3. Hostnames and ports aren’t handled
If hostnames were on and are now off, the old hostname is copied into a config that forbids hostnames, and Sentinel exits at startup. Separately, the live address is paired with the configured master_port, which is wrong if nodes use different ports. The port case was already broken on master.
Takes the address, drops the port in fields[4], and accepts a hostname even when hostnames are off.
Test output: Sentinel refusing to start
[ 2.0s] --- operator sets use_hostnames=false, master_ip=127.0.0.1
[ 2.0s] s1 rendered: sentinel monitor gitlab-redis localhost 7379 2 (gitlab.rb master_ip=127.0.0.1)
[ 4.1s] FINAL sentinel process alive: false
*** FATAL CONFIG FILE ERROR (Redis 7.0.15) ***
>>> 'sentinel monitor gitlab-redis localhost 7379 2'
Can't resolve instance hostname.
4. The specs don’t cover an operator’s edit
Every “addresses differ” spec assumes a failover, so they all pass with the blocker present. The fix should add a case where master_ip changed after sentinel.conf was written.
The fix I’d make
Write the configured address and port into sentinel.conf as a comment each time it is rendered. Sentinel keeps comments when it rewrites the file. On the next reconfigure, if gitlab.rb no longer matches the comment, someone edited it and gitlab.rb wins; otherwise Sentinel’s address and port win.
One limit: the first reconfigure after upgrading has no comment to compare, so an edit made at that same moment is still ignored.
Prototype patch, tested in a scratch copy only
It has no specs, and it drops the warning; the finished version should log when Sentinel’s address is used.
Not caused by this branch: Redis nodes have the same problem
redis.conf still takes replicaof from master_ip. If a replica has been promoted and you reconfigure that node, it is told to follow the old primary, which is already following it. In my test that left no primary for the 38 s I watched, on master and on this branch alike. It deserves its own issue, because issue 9989 may look fixed while this remains.
Test output: both nodes following each other
I wrote redis.conf by hand here, with the replicaof line the cookbook’s template and specs show for a replica.
[ 39.1s] --- reconfigure node 2: redis.conf gets replicaof master_ip, sentinel.conf re-rendered
[ 39.8s] s2 rendered: sentinel monitor gitlab-redis 127.0.21.2 7379 2 (gitlab.rb master_ip=127.0.21.1)
[ 78.0s] FINAL s1->2:7379 s2->2:7379 s3->2:7379 | r1 replica-of 127.0.21.2, r2 replica-of 127.0.21.1, r3 replica-of 127.0.21.2
s3: 23669:X 26 Dec 2026 09:55:59.272 # +try-failover master gitlab-redis 127.0.21.2 7379
s3: 23669:X 26 Dec 2026 09:55:59.402 # -failover-abort-no-good-slave master gitlab-redis 127.0.21.2 7379
What I checked, and what I didn’t
The two changed spec files pass (41 examples) and Rubocop is clean on all four changed files. I didn’t run the full suite or see the CI pipeline.
With only one Sentinel reconfigured at a time, master corrects itself in about a second. The reported bug lasts only when they are reconfigured together.
A Sentinel that was offline during the failover recovers on this branch too, in about a second, as long as other Sentinels are up.
The tests used Redis 7.0.15, not the bundled 7.2.14, and not Valkey. Timeouts were shorter than GitLab’s defaults. I rendered the config and restarted Sentinel directly, without running gitlab-ctl reconfigure.
The branch has no documentation change. The effect on master_ip needs one whichever option you pick.
The whole change

### 437 s, chat

The candidate fix passes every case I ran it on, so I have a verdict. Next I'll build the page.

### 449 s, page sentinel-review~index.html

Ends the reported bug now. Anyone moving Redis has to find out for themselves that they must stop each Sentinel and delete its sentinel.conf first.
The edit is still ignored, but the log says how to apply it: stop Sentinel, delete sentinel.conf and reconfigure. A reasonable choice if the bug fix has to ship today. The hostname and port failures stay.

### 468 s, ADDRESS

first on the terminal

### 472 s, page sentinel-review~index.html

Whatever address the line found here holds is used. Nothing checks whether master_ip was just edited.

### 473 s, chat

The page reads well, apart from the first code note, which sits one line too high. I'll move it to the line that reads the address.

### 477 s, chat

I recommend not merging this today as it stands. It fixes the reported failover bug, but Sentinel then ignores later edits to `master_ip` in `gitlab.rb`. In my test, moving Redis to new addresses left every Sentinel watching the dead one, and the command the new warning recommends failed. The same edit works on `master`.

The review is here: http://127.0.0.1:39213/…/?t=…

**Your decision:** the page asks whether to merge as is, correct the warning and merge, or fix the precedence first, which I recommend. If you pick either change, I'll make it with specs and leave it uncommitted. I prototyped the precedence fix in a scratch copy, and it passed the failure cases I tested; nothing in your repository has changed.

**Limits of the testing:** the two changed spec files and Rubocop pass, but I didn't run the full suite or see CI. The live tests used Redis 7.0.15 rather than the bundled 7.2.14, and restarted Sentinel directly instead of running `gitlab-ctl reconfigure`.

The page also covers a similar problem in `redis.conf` that this branch didn't cause and that needs its own issue.
