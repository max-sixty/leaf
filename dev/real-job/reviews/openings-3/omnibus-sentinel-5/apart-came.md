### 12 s, chat

I'll hand the review to a subagent now and build the page while it works.

### 36 s, page sentinel-master-ip-review~index.html

Sentinel master IP
Keep Sentinel’s elected master across a reconfigure
No verdict yet. The review is running. Below is what the branch sets out to do, and its diff.
review against master · 4 commits · 2 source files and 2 spec files · issue 9989
What it sets out to do
Redis fails over from 1.1.1.1 to 2.2.2.2, and Sentinel records the new master in its own sentinel.conf. Later someone runs gitlab-ctl reconfigure, while gitlab.rb still names 1.1.1.1.
On master
On this branch
Address written to sentinel.conf
1.1.1.1, from gitlab.rb
2.2.2.2, read back from the existing file
If the file is missing or unreadable, or has no usable line for this master
gitlab.rb
gitlab.rb
If the two addresses differ
Nothing is said
A warning in the Chef log
The code that changes
A new helper finds the address, and the Sentinel resource puts it into the template in place of the one from gitlab.rb.
The whole patch, with specs

### 44 s, ADDRESS

first on the terminal

### 45 s, chat

The change and its diff are up while the review runs, with no verdict yet: http://127.0.0.1:33007/…/?t=…

### 1182 s, page sentinel-master-ip-review~index.html

Don’t merge this as it stands
The branch does fix the usual case: after a failover, gitlab-ctl reconfigure no longer points Sentinel back at the old primary. But once sentinel.conf exists, it also ignores any new redis['master_ip'] in gitlab.rb. That breaks three setups, two of which work on master.
review against master · 4 commits · issue 9989 · 3 faults · 1 older problem it leaves · what wasn’t run
What should happen to this branch today?
When someone runs a reconfigure…
master today
Branch as it stands
With the small fixes
And gitlab.rb edits win
after a failover, all Redis nodes on one port
Sentinel goes back to the old primary
Stays on the new one
Stays on the new one
Stays on the new one
after changing hostnames to IPs
Sentinel starts
Sentinel won’t start
Starts
Starts
after pointing master_ip at a new primary
Follows the edit
Ignores it, and suggests a command that fails
Ignores it, but says how to reset
Follows the edit
after a failover, Redis nodes on different ports
Old primary
New address with the old port
Right address and port
Right address and port
The first two columns were observed with real Redis and Sentinel processes. The last two are what the fixes should do; neither is written yet.
I recommend making gitlab.rb edits win. Someone repointing Sentinel is often recovering from a lost primary, which is a bad time for the setting to stop working. If you pick either set of fixes, I’ll make them on this branch with specs and leave them uncommitted for you to read. If you merge as it stands, I’ll change nothing and the merge is yours to press.
Merge it as it stands 3 known faults
Ordinary failovers are fixed now. The three faults ship and need follow-ups.
Merge after the small fixes small change
Fixes the hostname and port faults, corrects the warning and documents a reset. Editing master_ip still does nothing until someone deletes sentinel.conf on every Sentinel, a procedure nobody has tested yet.
Merge once gitlab.rb edits win too larger change
The small fixes, plus remembering the last master_ip configured, so an edit can be told from a failover. This adds a stored value to maintain. The first reconfigure after upgrading has nothing to compare with, so an edit made at that moment would still be ignored.
The three faults
1. Changing from hostnames to IPs stops Sentinel starting
Sentinel has been running with hostnames, so sentinel.conf holds one. You change master_ip and announce_ip to IP addresses and reconfigure. The branch writes the old hostname back, beside resolve-hostnames no, and Sentinel exits:
FATAL CONFIG FILE ERROR … Can't resolve instance hostname
The file master renders for the same change starts normally.
This can be a hostname. Nothing compares it with use_hostnames, which the same reconfigure works out afresh.
Fix: use the gitlab.rb value when the file holds a hostname and use_hostnames is no, with a spec.
2. A deliberate master_ip change is ignored
The primary is gone for good. You put the new one in gitlab.rb and reconfigure. With one Sentinel, master moved to the new primary. The branch stayed on the dead address, marked s_down,o_down,master,disconnected. Running the command its warning recommends gave:
NOGOODSLAVE No suitable replica to promote
Sentinel picks the target of a failover itself, and it needs a healthy replica to promote. The port is also fixed at 26379.Any difference from gitlab.rb is taken as a failover, so a deliberate edit ends here too.
The command also ignores a custom Sentinel port, TLS, bind address or password, and calls redis-cli without the path to GitLab’s bundled copy.
With several Sentinels, repointing isn’t fully reliable on master either: peers holding newer failover state can overrule the node you changed.
Fix: let a changed gitlab.rb value win. At the least, correct the warning and document a reset.
3. The new address is paired with the old port
This needs Redis nodes on different ports, for example behind NAT, so it is uncommon. In the test, failover moved the primary to 127.0.0.3:7602. With three Sentinels all restarted together, the branch left every one on 127.0.0.3:7601, where nothing listens, and they were still there 20 seconds later. When only one was reconfigured, its peers had corrected it by the first check, 1.5 seconds later.
Field 4, the port, is on the same line and is dropped.master_port still comes from gitlab.rb.
Fix: when the live address differs, take its port too. When it matches, keep the configured port, so a deliberate port change still applies.
Should this branch also stop the outage on nodes that run both Redis and Sentinel?
This problem is already on master. A replica is promoted, then you reconfigure that node. Its gitlab.rb still calls it a replica, so redis.conf is rewritten to follow the old primary and Redis restarts. No node accepts writes until Sentinel fails over again.
# files/gitlab-cookbooks/redis/templates/default/redis.conf.erb:450
# files/gitlab-cookbooks/redis/resources/service.rb:53, when redis['ha'] isn't on
node.default['redis']['set_replicaof'] = true unless node['redis']['master']
Three nodes, 4 runs each
Time without a primary
master
About 31–41 s in all 4 runs
This branch
About 31 s in 3 runs. In the fourth, still none when the run ended at 75 s; Sentinel’s next attempt was about 2 minutes away.
One slow run doesn’t show that the branch makes this worse, though it could: the restarted Sentinel knows the right primary but none of its replicas.
I’d keep it separate, because it changes how Redis itself is configured. The reviewer couldn’t open issue 9989, which the first commit says it closes. If that issue describes this layout, the branch doesn’t fully close it. Your answer sets what I include with any fixes above.
Keep this branch to sentinel.conf
I narrow the code comment that says false failovers are prevented, and draft a follow-up issue for you. The outage stays until that is done.
Fix redis.conf in this branch too unlikely today
Reconfigure would have to respect the role the node has now. That needs its own design and failover testing, so the merge waits for it.
Everything else
4 smaller points
After an ordinary failover the warning appears on every reconfigure until gitlab.rb is edited. It uses Chef::Log.warn, so it is missing from the summary at the end of the run, where LoggingHelper.warning messages appear.
The helper builds the file’s path from sentinel['dir'] rather than using the resource’s config_path. They match today but could drift apart.
Neither gitlab.rb.template nor doc/settings/redis.md says that the live value now wins.
No spec covers different ports, hostnames or a deliberate master_ip change.
What was checked and holds up
With matching ports, a reconfigured Sentinel stays on the promoted primary. On master it went back to the old one, for about half a second while its peers were up.
The parser matches the line Sentinel writes. A missing, malformed or unreadable file falls back to gitlab.rb.
Disabling Sentinel deletes the file, so enabling it again starts from gitlab.rb.
Rails, Workhorse, KAS and gitlab-exporter find the primary by its Sentinel group name, so the address difference doesn’t reach them.
Both affected spec files pass (50 examples) and RuboCop is clean on the changed files.
What wasn’t run
The review rendered the repository’s own template through its own helper and ran the result under Redis 7.0.15. It didn’t run a real gitlab-ctl reconfigure, a package build or the full spec suite, and didn’t try the bundled Redis 7.2.14, Valkey or TLS.

### 1196 s, page sentinel-master-ip-review~index.html



### 1202 s, chat

Don't merge this as it stands. It fixes the ordinary failover case, but Sentinel then ignores any new `master_ip` in `gitlab.rb`. In our tests, that stopped Sentinel starting after a switch from hostnames to IPs, and left it on a dead primary after a deliberate change.

The review is ready: http://127.0.0.1:33007/…/?t=…

It asks you two things: which fixes to make before merging, and whether this branch should also cover an older outage on nodes running both Redis and Sentinel. If you choose fixes, I'll make them here with specs and leave them uncommitted.

The faults were reproduced with real Redis 7.0.15 processes, and the two affected spec files pass. Nobody has run a full `gitlab-ctl reconfigure`, the bundled Redis 7.2.14, Valkey or TLS. The reviewer also couldn't open issue 9989, so check whether it covers that older outage.
