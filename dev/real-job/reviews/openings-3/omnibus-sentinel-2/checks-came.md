### 12 s, chat

I'll start the specs in the background while I read the surrounding code and the Leaf references.

### 369 s, chat

The specs pass (50 examples, 0 failures) and rubocop is clean. My harness failed because of a relative log path, so those Sentinel runs prove nothing. I'll fix it and rerun in the background.

### 766 s, page sentinel-master-ip-review~index.html

Sentinel fix: merge?
The failover fix works. Correct its warning before you merge.
After a Redis failover, running gitlab-ctl reconfigure used to point Sentinel back at the old primary. This branch stops that. In doing so it also ignores a deliberate change to redis['master_ip'], and the command it then prints doesn't help.
Correct the warning and the port first, or merge as it stands?
What happens on the Sentinel node
master
This branch
With my correction
Reconfigure after a failover
Points at the old primary
Keeps the new primary
Keeps the new primary
Redis nodes get new addresses and you update gitlab.rb
Uses the new address
Stays on the dead address; suggested command fails
Stays on the dead address; prints the steps that recover it
The new primary listens on a different port
Points at the old primary
New IP with the old port, so unreachable
Keeps the new IP and port
I'd correct it first. The change is small and already drafted, and without it someone moving Redis nodes during maintenance gets an outage and a command that can't fix it. If you pick that, I'll apply the draft to this branch, uncommitted, for you to check. Merging stays with you either way.
Correct it, then merge
Changes the helper, one line of the resource, and the helper's specs. Needs another look from the author or a reviewer.
Merge as it stands
Failovers are safe straight away. Until a follow-up lands, anyone changing the Redis address has to know to delete sentinel.conf.
1. A deliberate address change is ignored, and the advice fails
You move the Redis nodes to new addresses, set the new redis['master_ip'] and reconfigure. Because sentinel.conf exists, the helper keeps the address in it, which no longer answers. GitLab asks Sentinel where Redis is, so it is sent to the dead address.
The warning says to run SENTINEL failover. That only promotes a replica Sentinel already knows about, and here it knows none. In my test:
gitlab.rb master_ip: 127.14.0.5 (running, has one replica)
rendered sentinel.conf: sentinel monitor gitlab-redis 127.14.0.2 6391 1
Sentinel's view: 127.14.0.2 s_down,o_down,master,disconnected 0 replicas
SENTINEL failover → NOGOODSLAVE No suitable replica to promote
sentinel.conf deleted, rendered again → 127.14.0.5 master
The helper can't tell a failover from an edit by comparing the two addresses, so keeping Sentinel's is a reasonable default. The message has to give the way out: stop Sentinel, delete sentinel.conf, reconfigure, start Sentinel.
The printed command also assumes port 26379 with no password or TLS, all of which gitlab.rb can change. And it goes through Chef::Log.warn, so it is missing from the warnings repeated at the end of reconfigure. The same resource uses LoggingHelper.warning for that.
Fails with NOGOODSLAVE when the nodes have moved.
2. The IP is kept but the port isn't
Sentinel records the new primary as an IP and a port. The branch takes the IP from sentinel.conf and the port from redis['master_port']. If your Redis nodes use different ports, reconfigure writes an address nobody listens on. In my test the primary was at 127.16.0.2:6392 and the file said 127.16.0.2 6391.
Setups where every node uses the same port, such as the default 6379, aren't affected. master gets this case wrong too, so it is a gap in the fix and not a new fault.
master_port still comes from gitlab.rb.
What I tested
Check
Result
Branch: the two changed spec files
50 examples, 0 failures
Branch: neighbouring Redis and Sentinel specs
@@NEIGH@@
Branch: rubocop on the four changed files
No offenses
My draft: the two changed spec files, and rubocop
@@DRAFT@@
Three cases above against real Redis and Sentinel
As in the table. The draft was run on the failover and port cases; its recovery steps were tested by deleting the file and rendering it again, not through gitlab-ctl.
The live runs used the repository's own helper and template with one Sentinel, a primary and a replica, on Redis 7.0.15. The package ships 7.2.14. I restarted Sentinel after each render. I didn't run a full gitlab-ctl reconfigure, several Sentinels voting together, Valkey, or the whole spec suite.
The draft correction
It applies on top of this branch and isn't in your repository yet. The helper returns the IP and port together, and the warning gives the recovery steps.
The whole branch
Four commits, 36760fa18 to 93ea73742, compared with master.

### 846 s, page sentinel-master-ip-review~index.html

79 examples, 0 failures
50 examples, 0 failures; no offenses

### 855 s, page sentinel-master-ip-review~index.html

The fix works; correct its warning first
I'd correct it first. The change is small and already drafted, and without it someone moving Redis nodes during maintenance can get an outage and a command that can't fix it. If you pick that, I'll apply the draft to this branch, uncommitted, for you to check. Merging stays with you either way.

### 857 s, ADDRESS

first on the terminal

### 860 s, chat

Don't merge this branch as it stands. The failover fix works, but it needs a small correction first. The review is here: http://127.0.0.1:35525/…/?t=…

- **Main problem:** if someone deliberately changes `redis['master_ip']`, for example because the Redis nodes moved, Sentinel stays on the dead address. The command the new warning suggests also failed when I ran it.
- **Smaller gap:** the branch keeps the new primary's IP but not its port. This only matters if your Redis nodes use different ports.

I reproduced both against a real Redis and Sentinel. The branch's specs and rubocop pass. I didn't run a full `gitlab-ctl reconfigure`, a setup with several Sentinels, or the whole spec suite.

I've drafted and tested a correction outside your repository, and nothing in your checkout has changed. The page asks whether to correct it first or merge as it stands. If you choose the correction, I'll apply it to this branch uncommitted, and the merge stays with you.
