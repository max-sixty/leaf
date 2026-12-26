### 11 s, chat

I'm handing the fault-finding to an independent reviewer while I build the page.

### 35 s, page sentinel-master-ip-review~index.html

Sentinel master IP
Merge the Sentinel master IP fix?
No verdict yet. A separate review of the code is running, and its verdict and findings will appear here.
Branch review at 93ea73742, 4 commits on top of master at 36760fa18. 2 code files, 2 spec files.
What the change sets out to do
Say gitlab.rb names 10.0.0.1 as the Redis primary. It dies, Sentinel promotes 10.0.0.2, and later someone runs gitlab-ctl reconfigure on a Sentinel node.
On master
On this branch
Address written to sentinel.conf
10.0.0.1, from gitlab.rb
10.0.0.2, read back from the existing sentinel.conf
If the file or its monitor line is missing or unreadable
10.0.0.1
10.0.0.1, as before
If the two addresses differ
Nothing is said
A warning is logged
The code that does it
A new method, live_master_ip, reads the address. One line in the service resource passes it to the template.
The whole patch, with specs

### 55 s, ADDRESS

first on the terminal

### 57 s, chat

The change and its diff are up, no verdict yet: http://127.0.0.1:36459/…/?t=…

### 58 s, chat

The page is ready to read while the review runs: http://127.0.0.1:36459/…/?t=…

It shows what the change sets out to do and its diff. There is no verdict yet, so don't merge on it. When the reviewer reports, I'll put the verdict, the findings and any decision for you on the same page.

### 522 s, chat

The linked issue is already closed upstream, which could change the decision, so I'm checking how it was closed.

### 530 s, chat

This exact commit was merged upstream and then reverted. I need the reason.

### 566 s, page sentinel-master-ip-review~index.html

Don’t merge the Sentinel master IP fix
GitLab already merged this exact commit, 93ea73742, and later reverted it. After an upgrade to 19.3 or 19.4, Sentinel could keep pointing GitLab at a Redis replica, and GitLab returned 500 errors. A separate code review, done without knowing that, also said not to merge.
What should happen to this branch?
The bug it targets is real: a reconfigure after a failover points Sentinel back at the old primary, which issue 9989 blames for a 23-minute customer outage. Not merging leaves that bug in place. Until it is fixed, update redis['master_ip'] in gitlab.rb after a failover, before anyone reconfigures.
I’d drop it. Patching the faults below would keep the design that upstream backed out. I won’t merge, push or delete anything on your answer.
Drop the branch
Reconfigure behaves as it does on master today. I’ll write a short closing note here for you to post.
Drop it and plan a different fix
I’ll draft a design on this page that separates the settings Omnibus writes from the state Sentinel keeps. No code until you approve it.
Merge it anyway
You’d merge it yourself, and take on the failure upstream reverted and the faults below. I’ll draft follow-up issues for them here.
What happened upstream
Date
Event
3 Aug 2026
!9568 merges. Its head commit is this branch’s head commit.
16 Sep 2026
!9772 reverts it for 19.5. Internal testing had seen application processes stall and the load balancer return 503s.
14 Dec 2026
GitLab Support adds a check for installations left with a stale primary by 19.3 or 19.4.
The revert gives this reason. Sentinel keeps the elected primary, its election counters, and the replicas and peers it knows about in sentinel.conf. This change preserves only the primary’s address and overwrites the rest, so the file can contradict itself. The revert calls itself containment, not a solution. I found no replacement fix: upstream master has the old behaviour today.
Your local master is from 30 June, so it shows neither the merge nor the revert.
Faults in the code itself
The reviewer found these by running the branch’s helper and template against real Redis and Sentinel 7.0.15. I checked the cited lines but did not repeat the runs.
1. Switching from hostnames to IPs stops Sentinel from starting
High, new on this branch. An operator replaces the hostnames in gitlab.rb with IPs and reconfigures. The old hostname is kept while hostname support is turned off, and Sentinel exits with Can't resolve instance hostname. The same edit works on master. Every later reconfigure reads the hostname back, so someone has to fix the file by hand.
Only an empty value is rejected. A hostname passes even when hostnames are now turned off.
2. Edits to master_ip are ignored, and the warning gives bad advice
High, new on this branch. An operator points master_ip at a new server. In the test, that was 127.0.0.3, and Sentinel stayed on 127.0.0.2. Running the command from the warning then promoted 127.0.0.1. The warning is also easy to miss, because it goes only to the reconfigure log.
This command cannot name a target, and it assumes port 26379 with no password or TLS.
3. The kept address is paired with the configured port
Medium, new on this branch. This matters when Redis nodes use different ports. Sentinel had recorded 127.0.0.5 6392, and reconfigure wrote 127.0.0.5 6391, where nothing listens. A lone Sentinel got stuck. With three, the other two corrected it within 2 seconds.
The port is in fields[4], and it is dropped.Only the address is replaced. master_port still comes from gitlab.rb.
4. False failovers continue where Redis and Sentinel share a node
Medium, already on master. A node set up as a replica is promoted, then reconfigured. Its redis.conf still tells it to replicate from the old primary. In a three-node run, Sentinel marked it down and failed back to the original primary. The branch’s code comment says it prevents this.
files/gitlab-cookbooks/redis/resources/service.rb, not touched by this branch
Decided from gitlab.rb, whatever Sentinel has promoted since.
files/gitlab-cookbooks/redis/templates/default/redis.conf.erb, not touched by this branch
Test gaps (low)
No specs cover hostname and IP changes, differing ports, or a deliberate master_ip edit.
“Returns the IP from the file” uses the same IP in the file and in gitlab.rb, so it passes whichever is used.
What was checked
The two changed spec files pass (50 examples) and rubocop is clean on the four changed files. With a single Sentinel and matching ports, the fix does what it claims: the promoted primary is kept. Nobody ran the full spec suite, a real gitlab-ctl reconfigure, or the Redis and Valkey versions the package bundles.
The whole patch
master at 36760fa18 to review at 93ea73742, 4 commits

### 570 s, chat

The revert settles it. I'm putting the verdict, the upstream record and the reviewer's findings on the page together.

### 584 s, chat

**Don't merge it.** GitLab already merged this exact commit on 3 August and [reverted it](https://gitlab.com/gitlab-org/omnibus-gitlab/-/merge_requests/9772) in September. It could leave Sentinel pointing GitLab at a Redis replica, causing 500 errors after upgrades to 19.3 or 19.4. Your local `master` is from June, so it shows neither event.

A separate code review, done without knowing about the revert, also said not to merge. It found two serious regressions. The changed specs pass, but nobody ran the full suite or a real `gitlab-ctl reconfigure`.

The bug this branch targets is real and stays unfixed if you don't merge. The page has a workaround, the evidence for each fault, and one question for you: drop the branch (my recommendation), plan a different fix, or merge anyway.

http://127.0.0.1:36459/…/?t=…
