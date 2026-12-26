### 8 s, the session gave

The user asked: "Review the change on this branch against master. I have to decide today whether to merge it."

The repository is ~/B/work (omnibus-gitlab), branch `review`, four commits on top of `master` (merge base 36760fa18). See `git diff master...review` and the commit messages. Read AGENTS.md there.

Review it as you would for the user directly: find what is wrong, prove it by reading the surrounding code and by running things where you can (specs, small scripts, rendering the template), and give a merge verdict. Don't modify the working tree or commit; put any scratch files in a fresh mktemp -d directory. Don't publish anything to outside services.

As soon as you have shown a fault to be real, send it to me with SendMessage (to: "main") before looking for the next one: file:line, what goes wrong, the concrete scenario, the evidence that shows it (command and output, or code quoted), how severe it is, and the fix you would suggest. At the end, return the whole review: verdict (merge / don't merge / merge after X) and why, every fault ranked by severity with small ones marked as such, what you ran and its results, what you could not check, and any decision that is left to the user.

### 289 s, the subagent sent

HIGH: editing redis['master_ip'] in gitlab.rb is now silently ineffective on any node that already has sentinel.conf, and the command the warning advises cannot fix it.
Where: files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb:34-57 (used at resources/sentinel_service.rb:75).
Why: the file value always wins over gitlab.rb. The code cannot tell "Sentinel failed over" from "the operator changed the setting".
Scenario: the first reconfigure had a wrong master_ip, or the Redis primary was re-addressed or replaced. The operator corrects gitlab.rb and reconfigures. Sentinel keeps monitoring the dead address on every later reconfigure.
Evidence: I rendered the real helper and ERB and started a real redis-sentinel 7.0.15. First config 127.0.0.9 (dead), then corrected to 127.0.0.2 (live):
  rendered: sentinel monitor gitlab-redis 127.0.0.9 7002 1
  flags: s_down,o_down,master,disconnected
  advised `SENTINEL failover gitlab-redis` -> NOGOODSLAVE No suitable replica to promote
With master's behaviour (configured IP rendered), the same correction gives flags: master, so this is a regression.
The advice is also wrong in general: SENTINEL failover lets Sentinel choose a replica, it cannot target an address. The printed command hardcodes 26379 and omits host, password and TLS.
Fix: record the last configured master_ip/port (e.g. in gitlab-sentinel.json) and keep the live value only while gitlab.rb is unchanged. At minimum, correct the message to give a working procedure (SENTINEL REMOVE + MONITOR and per-master settings, or stop sentinel, remove sentinel.conf, reconfigure).

### 293 s, the subagent sent

MEDIUM (high for affected setups): the live IP is kept but the port is not, so reconfigure after a failover can write an endpoint that does not exist.
Where: sentinel_helper.rb:46 takes only fields[3]; sentinel_service.rb:75 merges only 'master_ip'; the template line 79 still uses redis['master_port'] from gitlab.rb.
Scenario: Redis nodes with different ports (or NAT/Docker with redis['announce_port'], a documented option). Failover, then reconfigure.
Evidence, real Redis 7.0.15 with primary 127.0.0.1:7001 and replica 127.0.0.2:7002:
  after failover, Sentinel wrote: sentinel monitor gitlab-redis 127.0.0.2 7002 1
  after reconfigure, rendered:    sentinel monitor gitlab-redis 127.0.0.2 7001 1
  Sentinel: s_down,o_down,master,disconnected; num-slaves 0; -failover-abort-no-good-slave
Nothing listens there, and with no known replicas that Sentinel did not recover alone in my single-Sentinel run. Before this branch the address was stale but was at least a real node. Setups using one port everywhere are unaffected.
Fix: return IP and port together from the monitor line (fields[3], fields[4]) and merge both 'master_ip' and 'master_port'; add a spec with a different port.

### 296 s, the subagent sent

MEDIUM: switching from hostnames back to IPs makes Sentinel fail to start after reconfigure.
Where: sentinel_helper.rb:46-57 carries over whatever is in the file, with no check against use_hostnames (same file, line 17).
Scenario: sentinel.conf holds a hostname master (use_hostnames yes). The operator turns hostnames off and sets master_ip to an IP. The helper restores the hostname while the template writes "SENTINEL resolve-hostnames no".
Evidence (real helper + ERB + redis-sentinel 7.0.15; file has localhost, gitlab.rb has 127.0.0.1, use_hostnames no):
  >>> 'sentinel monitor gitlab-redis localhost 7001 1'
  Can't resolve instance hostname.  (FATAL CONFIG FILE ERROR, process exits)
With master's rendering the same change starts and answers PONG. Reconfiguring again reproduces the bad line, because the file still has the hostname.
Fix: the "gitlab.rb changed, so gitlab.rb wins" fix for the first finding covers this; otherwise fall back to gitlab.rb when the live value is not an IP and use_hostnames is 'no'.

### 659 s, the subagent sent

HIGH (existing behaviour the branch leaves in place, not a regression): the branch does not stop the false failover it says it prevents when reconfigure runs on the promoted Redis node.
Where: only sentinel.conf is fixed. files/gitlab-cookbooks/redis/resources/service.rb:52 and redis.conf.erb:450 still write `replicaof <gitlab.rb master_ip>` on any node with redis['master'] = false, then restart Redis.
Scenario: node1 is the configured primary, Sentinel promotes node2, the operator runs reconfigure on node2 (default redis['ha'] = false). node2 restarts as a replica of node1 while node1 is a replica of node2, so there is no primary.
Evidence: 3 Redis 7.0.15 + 3 Sentinels, quorum 2, GitLab default timeouts. Sentinel config came from the real helper/ERB; the redis.conf replicaof line was hand-written to match the cookbook logic. After "reconfigure" on node2, with this branch:
  +5s and +30s: node1 slave of node2, node2 slave of node1, all links down
  then +sdown, +odown, +try-failover, +switch-master node2 -> node1
That is about 37 seconds with no writable primary, then an unwanted failover. Running master's rendering gave the same sequence, and there the reset Sentinel had already corrected itself about 2 seconds after restart.
Fix: derive replicaof/role in redis.conf from the live state too. If that is a follow-up, narrow the code comment ("prevents reconfigure from triggering false failovers") and keep issue 9989 open for this part. I could not read the issue, so check its scope.

### 791 s, the subagent ended with

## Verdict: don't merge yet. Merge after faults 1 and 2 are fixed; fixing 1 can also cover 3.

The narrow goal works: when all nodes use the same Redis port and `gitlab.rb` hasn't changed, `sentinel.conf` keeps the post-failover primary. But the branch breaks correcting `redis['master_ip']`, which works on master. It also doesn't fully prevent the false failover its code comment says it prevents.

All faults below except the small ones were reproduced. I used the branch's real helper and ERB template with real Redis/Sentinel processes.

## Faults, by severity

**1. High, regression: correcting `redis['master_ip']` in `gitlab.rb` no longer takes effect once `sentinel.conf` exists.**
- **Where:** `files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb:34-57`. The value in the file always wins, so an operator's edit looks the same as a failover.
- **Scenario:** the first `master_ip` was wrong, or the primary was replaced or re-addressed. The operator corrects `gitlab.rb` and reconfigures.
- **Evidence:** I went from 127.0.0.9 (dead) to 127.0.0.2 (live). Sentinel was still given 127.0.0.9 and reported `s_down,o_down`. With master's rendering, the same correction works.
- **Misleading warning:** it advises `SENTINEL failover`, which returned `NOGOODSLAVE No suitable replica to promote`. That command can't target a chosen address anyway. The printed version also hardcodes port 26379 and omits host, password and TLS.
- **Fix:** store the last configured IP and port, for example in `gitlab-sentinel.json`. Keep the live value only while `gitlab.rb` is unchanged. Correct the advice in the warning.

**2. Medium, regression; high for affected setups: the live IP is kept but the port is not.**
- **Where:** `sentinel_helper.rb:46` and `resources/sentinel_service.rb:75`.
- **Scenario:** Redis nodes on different ports, or NAT/Docker with `announce_port`. Setups using one port everywhere are unaffected.
- **Evidence:** Sentinel had written `127.0.0.2 7002`; the re-render produced `127.0.0.2 7001`, where nothing listens. Sentinel reported the primary down with 0 replicas and could not fail over. This was a single-Sentinel run.
- **Fix:** read and merge IP and port together, and add a spec with differing ports.

**3. Medium, regression: switching from hostnames to IPs stops Sentinel from starting.**
- **Where:** `sentinel_helper.rb:46-57`. The old hostname is restored while the template writes `resolve-hostnames no`.
- **Evidence:** `FATAL CONFIG FILE ERROR ... Can't resolve instance hostname`. Master's rendering starts normally. Reconfiguring again doesn't help, because the hostname is still in the file.
- **Fix:** the fix for fault 1 covers this. Otherwise, fall back to `gitlab.rb` when the live value isn't an IP and hostnames are off.

**4. High impact, but already on master: reconfiguring the promoted node still causes an outage and a false failover.**
- **Where:** `files/gitlab-cookbooks/redis/resources/service.rb:52` and `redis.conf.erb:450` still write `replicaof <gitlab.rb master_ip>` on nodes with `redis['master'] = false`, and Redis restarts.
- **Evidence:** I used three Redis nodes and three Sentinels with GitLab's default timeouts. After a "reconfigure" of promoted node2, node1 and node2 were replicas of each other. There was no primary for about 37 seconds, then Sentinel failed back to node1.
- **Compared with master:** the outcome was the same. On master, the reset Sentinel had already relearned the right primary from its peers about 2 seconds after restarting. In a healthy multi-Sentinel cluster, this branch therefore gains little.
- **Fix:** also derive the Redis role in `redis.conf` from live state, or narrow the comment's claim and track this separately.

**Small, from reading the code:**
- The warning uses `Chef::Log.warn`, not `LoggingHelper.warning` as the same resource does. It is therefore missing from the end-of-reconfigure summary and easy to miss.
- `gitlab.rb.template` doesn't say that `master_ip` is now only the initial value for Sentinel.
- The "same master IP" and "configured master" spec contexts use the same setup and could be merged. No spec covers a changed `master_ip`, a different port or hostnames.

## What I ran
- **Specs:** the three Sentinel spec files gave 53 examples, 0 failures. `redis_spec.rb` gave 58 examples, 0 failures.
- **Rubocop:** the 4 changed files are clean.
- **Merge state:** `master` is still at the merge base (36760fa18), so there is nothing to conflict with.
- **Working tree:** no tracked files changed. The spec runs wrote git-ignored output such as `coverage/`.

## What I could not check
- A real `gitlab-ctl reconfigure` on an installed package. For fault 4, I wrote the `redis.conf` `replicaof` line by hand to match the cookbook logic; `redis_spec.rb` confirms the cookbook renders that line.
- The bundled versions, Redis 7.2.14 and Valkey 7.2.11. I tested with Redis 7.0.15.
- TLS setups, the text of issue 9989, CI results and the full spec suite.

## Decisions for the user
1. **Which value should win when `gitlab.rb` and `sentinel.conf` disagree?** I recommend that a changed `gitlab.rb` wins, and the live value wins otherwise.
2. **Does fault 4 belong in this change?** It is reasonable to defer it, but then issue 9989 shouldn't be closed as fully fixed unless its scope is only `sentinel.conf`.
