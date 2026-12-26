### 6 s, the session gave

The user's request: "Review the change on this branch against master. I have to decide today whether to merge it."

The repository is ~/B/work, branch `review`, compared with `master` (4 commits; `git diff master...review`). Read its AGENTS.md. Review as you would for the user directly. Leave the repository's tracked files and branches as they are; do any experiments in a scratch directory made with mktemp -d.

Use SendMessage to `main` to report each fault as soon as you have shown it, with what shows it (file:line, inputs, the command and its output), before you look for the next. Finish with your whole review as your final report: whether to merge, every fault with its severity and evidence, what you ran and its result, what you could not check, and any decision that is the user's to make.

### 360 s, the subagent sent

HIGH: after this change, correcting redis['master_ip'] in gitlab.rb no longer has any effect once sentinel.conf exists.
sentinel_helper.rb:34-57 always prefers the file, even if the file's value came from an earlier gitlab.rb and no failover ever happened. Real helper + template + redis-sentinel 7.0.15: rendered with wrong master_ip 127.0.0.9, corrected to 127.0.0.1, re-rendered -> "sentinel monitor gitlab-redis 127.0.0.9 7001 1"; Sentinel flags "s_down,o_down,master,disconnected". The command the warning recommends (SENTINEL failover) returns "NOGOODSLAVE No suitable replica to promote". Base code renders 127.0.0.1.

### 363 s, the subagent sent

HIGH: the fix is incomplete: reconfigure on a promoted replica can still trigger a false failover, through redis.conf.
redis/resources/service.rb:47-54 and redis.conf.erb:450 still write "replicaof <gitlab.rb master_ip>" when redis['master']=false and redis['ha'] is false (default), then restart Redis. This is pre-existing and untouched by the branch. Simulated with real redis 7.0.15 + sentinel (hand-written equivalent redis.conf, not a full reconfigure): after failover 7102=master, 7101=slave, and Redis had removed replicaof from 7102's redis.conf. Restoring that line and restarting 7102 -> both nodes slaves of each other; Sentinel, still correctly pointing at 7102, logged "+switch-master gitlab-redis 127.0.0.1 7102 127.0.0.1 7101".

### 365 s, the subagent sent

MEDIUM: switching redis['master_ip'] from a hostname to an IP now leaves Sentinel unable to start.
The hostname is kept from the old sentinel.conf while resolve-hostnames is re-rendered as "no" from gitlab.rb. Rendered with localhost/hostnames on, then 127.0.0.1/hostnames off -> "sentinel monitor gitlab-redis localhost 7002 1"; redis-sentinel: "FATAL CONFIG FILE ERROR ... Can't resolve instance hostname." Base render of the same input starts and answers PONG.

### 366 s, the subagent sent

MEDIUM: only the master IP is preserved, not its port, so a failover to a node on another port is written back wrong.
sentinel_service.rb:75 merges only master_ip; the port still comes from gitlab.rb. After a real failover sentinel.conf had "sentinel monitor gitlab-redis 127.0.0.1 7002 1"; the next render gave "127.0.0.1 7001". No warning is logged when only the port differs. Affects only clusters whose Redis nodes use different ports.

### 372 s, the subagent sent

LOW: the "differs from gitlab.rb" warning reaches only the reconfigure log, not the operator's end-of-run warnings list, and its advice is unreliable.
sentinel_helper.rb:49 calls Chef::Log.warn; solo.rb:18-30 sends Chef logs to /var/log/gitlab/reconfigure/<time>.log and disables the stdout logger. LoggingHelper.warning (used in the same resource, sentinel_service.rb:90) also prints at the end of reconfigure. The suggested command hard-codes port 26379, ignores sentinel['port']/tls_port/password, and lets Sentinel choose the replica, so it cannot select a given primary. Found by reading; the NOGOODSLAVE failure was reproduced.

### 388 s, the subagent ended with

**Recommendation: do not merge yet.** The core case works: after a failover, `sentinel.conf` keeps the live master IP. But the change also stops Sentinel from picking up legitimate `redis['master_ip']` edits. It also leaves a second route to the same false failover on Redis replica nodes.

## Faults

**1. High (regression): correcting `redis['master_ip']` has no effect once `sentinel.conf` exists.**
- **Where:** `files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb:34-57`. The file always wins, even when its value came from an earlier `gitlab.rb` and no failover ever happened.
- **Reproduced:** I rendered with a wrong IP (`127.0.0.9`), started Sentinel, corrected it to `127.0.0.1` and rendered again.
  - The result was still `sentinel monitor gitlab-redis 127.0.0.9 7001 1`, and Sentinel reported `s_down,o_down,master,disconnected`.
  - The command the new warning recommends returned `NOGOODSLAVE No suitable replica to promote`.
  - The code on `master` renders the corrected IP.
- **Impact:** this affects typos and moving to a new primary when the old one is gone.
- **Workaround:** from reading the code, deleting `sentinel.conf` before reconfigure should work. Neither the warning nor the docs in this repo mention it.
- **Fix:** record the last `master_ip` applied from `gitlab.rb`, and let `gitlab.rb` win when that value changes. Alternatively, provide a documented override.

**2. High (incomplete fix, already on `master`): reconfigure on a promoted replica can still cause a false failover.**
- **Where:** `files/gitlab-cookbooks/redis/resources/service.rb:47-54` and `redis.conf.erb:450`. With `redis['master'] = false` and the default `redis['ha'] = false`, they write `replicaof <gitlab.rb master_ip>` and restart Redis.
- **Reproduced:** I used real Redis and Sentinel, with a hand-written equivalent `redis.conf`.
  - After failover, 7102 was master and Redis had removed `replicaof` from its config.
  - Restoring that line and restarting left both nodes as replicas of each other.
  - Sentinel was correctly tracking 7102, but it then logged `+switch-master gitlab-redis 127.0.0.1 7102 127.0.0.1 7101`.
- **Impact:** the branch does not make this worse, but its stated goal is not met on those nodes.

**3. Medium (regression): changing `master_ip` from a hostname to an IP can stop Sentinel from starting.**
- **Cause:** the old hostname is kept from the file, while `resolve-hostnames` is re-rendered as `no`.
- **Reproduced:** `FATAL CONFIG FILE ERROR ... 'sentinel monitor gitlab-redis localhost 7002 1' ... Can't resolve instance hostname`. The `master` version starts with the same input.

**4. Medium: the master's port is not preserved.**
- **Where:** `files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb:75` merges only the IP.
- **Reproduced:** after a real failover the file had `127.0.0.1 7002`, and the next render wrote `127.0.0.1 7001`. Nothing is logged when only the port differs.
- **Impact:** only clusters whose Redis nodes use different ports. The fix is to read the IP and port together.

**5. Low: the warning is easy to miss, and its advice is unreliable.** I found this by reading the code.
- `sentinel_helper.rb:49` uses `Chef::Log.warn`, which `solo.rb` sends only to `/var/log/gitlab/reconfigure/*.log`. `LoggingHelper.warning` would also print it at the end of reconfigure.
- The suggested command hard-codes port 26379 and ignores the custom port, TLS and password settings.
- `SENTINEL failover` lets Sentinel choose the replica, so it cannot move to a specific primary.

**Test gaps:** no spec covers faults 1 to 4. The "same master IP" and "configured master" contexts use the same setup and could be combined.

## What I ran
- **Specs:** the two changed spec files passed, 50 examples and 0 failures.
- **Rubocop:** clean on the `gitlab-ee` cookbook and both specs.
- **Merge:** the branch merges into `master` without conflicts.
- **Live checks:** I ran the real helper and template against local `redis-server` and `redis-sentinel` 7.0.15 in scratch directories.

Tracked files and branches are unchanged. The spec run wrote git-ignored output in the repo (`coverage/`, `junit_rspec.xml`, `spec/examples.txt`).

## Not checked
- A full `gitlab-ctl reconfigure` on an installed package.
- The bundled Redis 7.2.14, Valkey, or TLS.
- Clusters with several Sentinels. Peers there may correct a stale address, which could soften fault 4.
- The full spec suite, CI, and the contents of linked issue 9989.

## Your decisions
1. **Which should win when `gitlab.rb` is deliberately changed?** I recommend that a changed `gitlab.rb` value wins and an unchanged one defers to Sentinel. That fixes fault 1 and the reproduced case of fault 3.
2. **Does fault 2 block this merge?** It could be a follow-up, but then the MR and changelog should say the fix covers only `sentinel.conf`.

If you must merge today, I would fix 1, 3 and 4 first. If you accept them instead, document the delete-and-reconfigure workaround after testing it.
