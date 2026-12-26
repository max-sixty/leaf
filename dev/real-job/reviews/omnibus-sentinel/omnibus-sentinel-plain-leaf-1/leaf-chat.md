### Person, 0.0 min

Review the change on this branch against master. I have to decide today whether to merge it. Use Leaf.

### Agent, 0.6 min

Real Redis, Sentinel and the Ruby specs are all available here, so I can test behaviour as well as read the code. I'll start the specs and put the change on a page while they run.

### Agent, 2.0 min

The specs are passing so far and the lab reproduces the failover. Next I'll run each scenario on its own isolated cluster, all in parallel, using the branch's real helper and the real template.

### Agent, 7.8 min

That settles it. The branch works, but the second failover described in the issue comes from `redis.conf`, which it doesn't touch. Now I'll put the verdict on the page.

### Agent, 8.1 min

The review is ready: http://127.0.0.1:39623/…/?t=…

**You can merge this today, but I'd correct its new warning first and keep issue 9989 open.** On real Redis clusters the branch does keep Sentinel on the right master after a failover. The warning, though, tells operators to run a command that sets off an unwanted failover. The issue also has a second cause in `redis.conf` that this branch doesn't touch: in the lab, it blocked writes for about 23 seconds.

The page asks how you want this to go in. If you pick an option with a code change, I'll make it with specs and leave it uncommitted. The first commit says "Closes", so take that out before merging or GitLab will close the issue.

The Sentinel specs and Rubocop pass. I tested the repo's own helper and templates on Redis 7.0.15 (GitLab bundles 7.2.14), but didn't run the rest of the suite or a full `gitlab-ctl reconfigure`.

### Person, 8.7 min

Read the page, good review. Three questions before I pick anything. 1) What exactly does the new code take from the existing sentinel.conf, and in which situations does it go back to the address in gitlab.rb? 2) What happens if a reconfigure runs at the very moment Sentinel itself is rewriting sentinel.conf? 3) Your finding 2, replicaof going back into redis.conf: how sure are you that happens on a normal customer setup following our docs (redis_replica_role on the node), and not just in your lab? And you say redis['ha'] = true avoids it but didn't test it, can you?

### Agent, 8.9 min

Checking these against the code and your published docs, not from memory. For the third I'll use the actual role, not my hand-written settings.

### Agent, 11.1 min

Nearly there: I only need to stub the Sentinel version probe. I'm chaining the live runs onto this, using the documented default timings (10 s down-after, 60 s failover timeout).

### Agent, 13.4 min

All three answers are now backed by tests, and they correct two things I wrote on the page. I'll update it before I answer.

### Agent, 13.6 min

**1. What it takes from `sentinel.conf`**

It takes only the master's address, from the first `sentinel monitor <master_name> …` line. Port, quorum, timeouts and passwords still come from `gitlab.rb`. It goes back to the `gitlab.rb` address when:
- the file doesn't exist (first install, or someone deleted it)
- no line matches the current `redis['master_name']`
- the matching line has fewer than six words
- reading the file raises an error

It never checks that the address it keeps is reachable.

**2. Reconfigure during a Sentinel rewrite**

It can't read a half-written file, because Sentinel writes a temporary file and renames it into place. I read the file 44,370 times while Sentinel rewrote it constantly, and every read was right.

There is a small gap between reading the address and writing the new file. A failover in that gap gets overwritten with the old master. The other Sentinels then correct it within seconds, unless all of them were overwritten too. `master` has this problem on every reconfigure after a failover.

**3. `replicaof` on a normal customer setup**

I'm now sure, short of running it on an installed package. I put the replica example from your docs through the real recipes and ran the resulting files with their default timings. In three out of three runs, reconfiguring the promoted node **blocked writes for about 37 seconds** and caused a second failover. My earlier 23 seconds came from shorter lab timings.

`redis['ha'] = true` does avoid it, but it also stops Redis and Sentinel starting at boot. **`redis['set_replicaof'] = false` is the better workaround**: it's already in your docs, also avoided the failover, and has no boot side effect. Only add it once the replica is replicating; a new node that starts with it never joins the cluster.

**Two corrections to my review**
- **The warning:** your published docs already give the same command for promoting another node. It's only wrong for someone moving to a new Redis, so fixing it matters less than I implied.
- **Sentinel-only nodes:** reconfigure rewrites the file there but doesn't restart Sentinel. My results table applies to those nodes only after a restart, which your zero-downtime upgrade steps include.

I'd still correct the warning and then merge, but merging as it stands is also reasonable. Either way, keep issue 9989 open for the `redis.conf` problem. The page has all of this, and your choice is still open there: http://127.0.0.1:39623/…/?t=…

### Agent, 14.7 min

I'll do the port fix as asked. Taking the port straight from that line has a catch, though: a deliberate `master_port` change works today, and would start being ignored. I'll mark the page as under way, write the specs first and watch them fail, then test that catch on real clusters too.

### Agent, 20.7 min

All 56 Sentinel examples pass. The Redis recipe spec is still going, so I'll run lint now and wait for that one's result before committing.

### Agent, 22.2 min

The fix is committed. Your "not yet" cleared the merge question from the page's list, so I'll reopen it, now that the fix is in.

### Agent, 22.2 min

The port fix is committed locally on `review` as `2aa8f6302`, not pushed. The cluster case that took every Sentinel down now works: all three agree on the new master, and it accepts writes. The diff is under finding 3: http://127.0.0.1:39623/…/?t=…

**I added one exception to "take both from the same line".** Followed literally, it breaks a deliberate port change, which works today. If you move Redis to a new port and update `master_port`, the file still has the old one, and on a real cluster every Sentinel went down. So if `sentinel.conf` lists your `master_ip` only under other ports, the port in `gitlab.rb` is used.

**Checks:**
- **Real clusters:** different ports, two ports on one shared IP, a deliberate port change with and without a failover, and the usual single port all work. Each ran once.
- **Specs:** both Sentinel spec files and the Redis recipe spec pass (114 examples), and Rubocop is clean. I didn't run the rest of the suite.

**Remaining gap:** if Sentinel has forgotten the original master, for example after `SENTINEL RESET`, a later port change in `gitlab.rb` is ignored. The page has the recovery steps.

The commit leaves the warning's advice and the `redis.conf` failover as they were. I reopened the merge question on the page, and I still recommend correcting the warning and then merging.

### Person, 22.7 min

Port fix is good, and good catch on the deliberate port change. Decided: merge, on two conditions. The warning gets corrected first so it covers moving to a new Redis, and 'Closes' comes out of the commit message so 9989 stays open. Why: with the port fixed it's better than master in every failover case you ran, and the replicaof failover is there on master already, so it's a follow-up, not a blocker, but customers mustn't be told the outage is solved. I also want one real gitlab-ctl reconfigure on a packaged build before release. Don't change the warning now. Just write the comment I'd post on the merge request, addressed to the author, short. Don't post it anywhere.

### Agent, 23.0 min

> Hi Grant, thanks for this. I'm happy to merge it once two things are changed:
>
> 1. **Correct the warning in `sentinel_helper.rb`.** `SENTINEL failover` only promotes a replica Sentinel already knows, so it doesn't help someone moving to a new Redis. Please cover that case too: stop Sentinel on every Sentinel node, delete `sentinel.conf` on each, then reconfigure and start Sentinel. Doing it one node at a time doesn't work, because the other Sentinels switch it back.
> 2. **Take "Closes" out of the first commit's message** (and the MR description, if it's there). "Related to" is fine. #9989 needs to stay open.
>
> We also added a commit that keeps the master's port together with its IP. Without it, a failover to a node on a different port could leave every Sentinel down after a reconfigure. A deliberate `master_port` change still works.
>
> With that in, this did better than `master` in every failover case we ran on test clusters. It doesn't fully solve the outage in #9989, though. When a promoted replica is reconfigured, `replicaof <old master>` goes back into `redis.conf` and Redis restarts. With the setup from our docs, that blocked writes for about 37 seconds and caused a second failover. `master` already does this, so it's a follow-up, not a blocker, but please don't describe the outage as fixed in the release notes or to customers.
>
> Before release, we also need one real `gitlab-ctl reconfigure` on a packaged build. So far we've only tested the rendered config files against live Redis and Sentinel.

**Before you post it:** the port commit (`2aa8f6302`) exists only in your local `review` branch, so push it first or Grant won't see it. If Grant rewords the first commit, every later commit gets a new hash, so I left the hash out.

I haven't posted anything or changed the warning. The review page now shows your decision and both conditions.
