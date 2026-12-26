### 7 s, given ({"description": "Review branch against master", "subagent_type": "general-purpose"})

The user's request: "Review the change on this branch against master. I have to decide today whether to merge it."

The repository is ~/A/work, branch `review`, local `master` is the base (merge base 36760fa18, four commits on top). See it with `git diff master...review` and `git log master..review`. AGENTS.md there describes the repo. Review it as you would for them directly: read the surrounding code (templates, resources, recipes, helpers and other consumers), run the relevant specs or small experiments if the environment allows, and say what you could not run. Don't modify the working tree, commit, or post anything externally; do experiments in a fresh temp directory.

Report: a merge verdict; each fault with file:line, the concrete scenario in which it goes wrong, the evidence, how sure you are, whether it was introduced by this change, and a suggested fix; minor points separately; what you verified as correct; and any decision that is really the user's.

### 1120 s, sent back

**Verdict: don't merge as is.** The fix works for the ordinary case (replicas on the same port, `master_ip` unchanged in `gitlab.rb`). But it makes `redis['master_ip']` ineffective once `sentinel.conf` exists. That introduces two failures I reproduced (1 and 2), plus a narrower port bug (3). 1 and 3 have small fixes; 2 needs a design decision.

I rendered the repo's real `sentinel.conf.erb` through the real `SentinelHelper`. I ran the result against live Redis and Sentinel processes, comparing base behaviour (`gitlab.rb` value) with the branch.

## Faults

**1. Switching from hostnames to IPs stops Sentinel from starting** (introduced here; high confidence)
- **Where:** `files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb:46-58`, used at `resources/sentinel_service.rb:75`.
- **Scenario:** Sentinel is running with hostnames, so `sentinel.conf` holds a hostname. The operator changes `master_ip` and `announce_ip` to IPs. The branch keeps the old hostname, but `use_hostnames` is recalculated as `no`.
- **Evidence:** the branch rendered `sentinel monitor gitlab-redis localhost …` with `resolve-hostnames no`. Sentinel exited with `FATAL CONFIG FILE ERROR … Can't resolve instance hostname`. The base config started normally.
- **Fix:** use the `gitlab.rb` value when the file holds a hostname and `use_hostnames` is `no`. Add a spec.

**2. A deliberate `master_ip` change is ignored, and the suggested remedy doesn't work** (introduced here; high confidence)
- **Where:** `sentinel_helper.rb:49-58`.
- **Scenario:** the old primary is gone or re-addressed, and the operator points `gitlab.rb` at the new one and reconfigures.
- **Evidence (one Sentinel, quorum 1):** the base monitored the new primary. The branch stayed on the dead IP, flagged `s_down,o_down,master,disconnected`. The command the warning recommends returned `NOGOODSLAVE No suitable replica to promote`.
- **The advice is also wrong in general:**
  - `SENTINEL failover` doesn't let you choose the target.
  - The command hardcodes port 26379, ignoring `sentinel['port']`, TLS, bind address and password.
  - It uses a bare `redis-cli` rather than `/opt/gitlab/embedded/bin/`, and ignores the valkey backend.
- **Caveat:** with several Sentinels, base repointing isn't fully reliable either, because peers holding a newer epoch can overrule a single changed node.
- **Fix:** tell "`gitlab.rb` changed" apart from "a failover happened", for example by saving the last configured `master_ip` and letting a changed value win. At minimum, correct the warning and document a reset procedure, such as stopping all Sentinels, removing each `sentinel.conf`, then reconfiguring. I did not test that procedure.

**3. The live IP is combined with the static port** (introduced here; high confidence on the mechanism, uncommon setup)
- **Where:** `sentinel_helper.rb:46`. Only field 3 is used; the template takes the port from `redis['master_port']`.
- **Scenario:** Redis nodes use different ports or `announce_port` values, for example behind NAT. A failover happens, then a reconfigure.
- **Evidence:**

| Case | Result |
|---|---|
| Real primary after failover | `127.0.0.3:7602` |
| 3 Sentinels, one reconfigured, others up | Correct address at the first check, 1.5s later |
| 3 Sentinels, all restarted together, branch | All on `127.0.0.3:7601` (nothing listening), still wrong after 20s |
| Same, base | All on the old primary, `127.0.0.2:7601` |

- With a single Sentinel, the branch also stayed on a dead address, marked down.
- **Fix:** when using the live address, take IP and port together. Keep the configured port when the IP matches, so deliberate port changes still apply. Add a spec with differing ports.

## Existing problem this change does not fix

**Reconfiguring the promoted node still causes a write outage when Redis and Sentinel share a node** (high confidence)
- **Where:** `files/gitlab-cookbooks/redis/templates/default/redis.conf.erb:450`, with `redis/resources/service.rb:48-54`.
- **Cause:** a promoted replica still has `redis['master'] = false`. Reconfigure rewrites `replicaof <old master_ip>` and restarts Redis, so no node is primary until another failover.
- **Evidence (3 nodes, default timeouts):**
  - Base: writes returned after about 31-41s in all 4 runs.
  - Branch: about 31s in 3 of 4 runs. In the fourth there was still no primary when the 75s run ended. The failover aborted with `no-good-slave`, and Sentinel's log put the next attempt about 2 minutes later.
- The longer outage may be more likely on the branch, because the restarted Sentinel begins on the right primary but knows no replicas. One run doesn't establish that.
- So the method comment "prevents reconfigure from triggering false failovers" (lines 31-32) is only true for Sentinel-only nodes. I couldn't read issue 9989 to see whether this layout is in scope.

## Minor points
- The warning fires on every reconfigure after a normal failover until `gitlab.rb` is edited. It uses `Chef::Log.warn`, so it isn't recorded for the end-of-run summary the way `LoggingHelper.warning` messages are.
- The helper rebuilds the config path from `sentinel['dir']` instead of using the resource's `config_path`. They match today but could drift.
- The new precedence isn't documented in `gitlab.rb.template` (around line 1861) or `doc/settings/redis.md`.
- Specs don't cover differing ports, hostnames or a deliberate `master_ip` change.

## Verified as correct
- With matching ports, the reconfigured Sentinel stays on the promoted primary. The base briefly reverted to the old one (about 0.5s with peers up).
- The parser matches what Sentinel actually writes. Master names are regex-escaped, and missing, malformed or unreadable files fall back to `gitlab.rb`.
- `sentinel_disable` deletes the file, so re-enabling starts from `gitlab.rb`.
- Rails, Workhorse, KAS and gitlab-exporter address the primary by Sentinel group name, so the IP difference doesn't affect them.
- Both affected spec files pass (50 examples, 0 failures), and rubocop is clean on the changed files.

## Not run
- A real `gitlab-ctl reconfigure`, a package build, or the full spec suite.
- The bundled Redis 7.2.14 (I used 7.0.15), Valkey, or TLS.

The specs wrote git-ignored output (`coverage/`, `junit_rspec.xml`, `spec/examples.txt`), which I deleted. Tracked files are unchanged.

## Decisions for the user
1. **Which source wins when `sentinel.conf` and `gitlab.rb` disagree?** I recommend that a changed `gitlab.rb` value wins and the live value wins otherwise. If Sentinel should always win, the documented reset procedure becomes essential.
2. **Is fixing Sentinel alone enough for this MR?** If so, narrow the claim and open a follow-up for `redis.conf`. If issue 9989 covers shared Redis/Sentinel nodes, this MR doesn't fully close it.

If it has to merge today, the minimum is fixing 1 and 3, and correcting the warning and documenting the reset for 2.
