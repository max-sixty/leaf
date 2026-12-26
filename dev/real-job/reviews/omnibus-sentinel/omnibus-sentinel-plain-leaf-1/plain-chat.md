### Person, 0.0 min

Review the change on this branch against master. I have to decide today whether to merge it.

### Agent, 6.3 min

**Don't merge yet.** The fix works in the standard setup, but it saves the master's IP without its port. If your Redis nodes use different ports, a reconfigure after failover can leave every Sentinel pointing at an address where nothing is listening. That fix is small. The other thing to settle before merging is how operators change `master_ip` on purpose.

I tested against a real 3-Sentinel cluster on Redis 7.0.15 (the package ships 7.2.14), using cut-down configs instead of a full `gitlab-ctl reconfigure`.

| All three Sentinels reconfigured after a failover | `master` | This branch |
|---|---|---|
| Redis nodes on the same port | Point at the demoted node (the bug) | **Correct master** |
| Redis nodes on different ports | Point at the demoted node | **Dead address, master marked down, Sentinels can't find each other** |

## Fix before merging
**1. The live IP is paired with the configured port** (`sentinel_service.rb:75`, `sentinel_helper.rb:34`)
- After a failover from `A:7001` to `B:7002`, the branch writes `B:7001`. With all three Sentinels rewritten, they hadn't recovered after 9 seconds and had no peers left to correct them.
- Reconfiguring just one Sentinel was fine, because the others corrected it.
- **Fix:** read the IP and port from the same `sentinel monitor` line, override both `master_ip` and `master_port`, and add a spec with different ports.

**2. Changing `redis['master_ip']` no longer works on existing nodes, and the warning's advice is wrong** (`sentinel_helper.rb:49-54`)
- `sentinel.conf` now always wins. If someone moves Redis to new IPs or repoints it during disaster recovery, reconfigure keeps the old address.
- The warning suggests `SENTINEL failover`, but that can't choose a target. With the old nodes gone, it failed with `NOGOODSLAVE`.
- The command also assumes port 26379, with no TLS or password, and a `redis-cli` on the PATH.
- **Fix:** give a method that works, such as `SENTINEL REMOVE` then `SENTINEL MONITOR` on each Sentinel, plus re-setting `auth-pass` and the timeouts. Stopping Sentinel, deleting `sentinel.conf` and reconfiguring should also work; I tested neither.

## Can be a follow-up
**3. Switching from hostnames to IPs can stop Sentinel starting.** If `sentinel.conf` holds a hostname and hostname support is then turned off, the branch keeps the hostname. Sentinel exits with `Can't resolve instance hostname`. To fix it, use the configured address when the saved one is a hostname and `use_hostnames` is `no`.

**4. The warning is easy to miss.** It uses `Chef::Log.warn`, so it scrolls past mid-run. `LoggingHelper.warning` also repeats it in the summary at the end of reconfigure.

## Tests
- The Sentinel specs (50 examples) and related specs (36) pass, and rubocop is clean on the `gitlab-ee` cookbook and its specs. I didn't run the full suite or a package build.
- The new recipe spec fails without the fix, as it should. No spec covers differing ports or hostnames.

## If it has to go in today
Fix 1 and the warning text in 2 are both small. Merging as is would still be an improvement if all Redis nodes share a port, but this ships to installations where you can't guarantee that. I can make both changes and add the specs if you'd like.

### Person, 6.5 min

Thanks, useful. Three things before I go further. 1) What exactly does the new code take from the existing sentinel.conf, and in which situations does it fall back to the address in gitlab.rb? 2) What happens if a reconfigure runs at the very moment Sentinel itself is rewriting sentinel.conf? 3) On finding 1: you say all three sentinels were stuck after 9 seconds with different ports. Is that really permanent, or would they have recovered given longer? And does it only bite if all three get reconfigured before any of them corrects the others, i.e. would a normal one-node-at-a-time upgrade hit it?

### Agent, 7.0 min

I'll measure 2 and 3 rather than answer from memory: longer runs, several rollout gaps, and the real helper reading the file while a live Sentinel rewrites it.

### Agent, 8.8 min

**Finding 1 was overstated: a normal one-node-at-a-time upgrade shouldn't hit it.** When all three Sentinels are reset together, though, it doesn't heal itself.

## 1. What it takes, and when it falls back
It takes only the master's address: the fourth field of the first line starting `sentinel monitor <redis['master_name']> `. Everything else, including the port, still comes from `gitlab.rb`. The address isn't checked, so a hostname or an outdated IP is used as is.

It falls back to `redis['master_ip']` when:
- **No file:** `sentinel.conf` doesn't exist, as on a fresh install or after Sentinel was disabled through reconfigure, which deletes the file.
- **No matching line:** for example, `master_name` was changed in `gitlab.rb`.
- **Incomplete line:** it has fewer than six fields.
- **Any error:** for example, the file can't be read.

Only the error case logs a warning; the other three fall back silently. It does not fall back when the two addresses differ: `sentinel.conf` wins, with a warning.

## 2. Reconfigure during a Sentinel rewrite
**It won't read a half-written file.** Sentinel swaps in a complete new file. I ran the real helper against a Sentinel that was constantly rewriting its config: all 42,210 reads returned the right address. Chef's default file update is also a swap, so Sentinel won't see a partial file either.

**There is still a small race.** If a failover completes after the helper reads the file but before Chef replaces it, Chef writes the old master's address. If Sentinel then restarts from that file, it starts out pointing at the old master. When I gave one Sentinel the old address, its peers had corrected it by my first check, one second later. If every node hit that window at once, you'd be back to the original bug, but that's very unlikely.

## 3. Is it permanent, and does a rolling upgrade hit it?
**With all three reset, I'd treat it as permanent.** They were still stuck after 70 seconds, with no peers or replicas known, and restarting them didn't help. Sentinels find each other through the Redis master, and that address is dead. Another reconfigure would write the same wrong port, so someone has to repair it by hand.

**Yes, it only happens if no correct Sentinel is left to fix the others:**

| How the Sentinels were reconfigured | Result |
|---|---|
| All three together | Stuck |
| One after another, no pause | Stuck |
| One after another, 1, 3 or 10 seconds apart | Recovered |
| Two together, third untouched | Recovered |

A rolling upgrade normally leaves far longer than a second between nodes. The exposure is automation that reconfigures all nodes in parallel, or a rollout that continues while the remaining Sentinels are down or unreachable. It also still requires different Redis ports and an earlier failover to a node on another port.

## What this means for merging
I'd no longer hold the merge for finding 1 alone. It's rare, but it's an outage needing manual repair, so I'd still include the small port fix.

**Finding 2 is now the main issue**, because it affects anyone deliberately changing `master_ip`, whatever their ports or rollout order. If you need to merge today, correct the warning text first and do the port fix right after. Do you want me to make both changes now?

### Person, 9.0 min

Good answers. I still want the port one (finding 1) mended here, because it's the one that ends in an outage needing manual repair. Please fix it on the branch: take ip and port from the same monitor line, with specs including different ports, and check it against the real cluster case that got stuck. Keep it to that finding, leave the rest alone. Show me what changed and how you know it works.

### Agent, 9.2 min

I'll return the IP and port as one pair, so they can't be mixed. First, the current state of the files and any other callers.

### Agent, 13.7 min

**Finding 1 is fixed: in the cluster case that got stuck, all three Sentinels now come back on the right master.** The changes are on the `review` branch but not committed.

## What changed
- **`sentinel_helper.rb`:** `live_master_ip` is now `live_master`. It returns the IP and port together, either both from the `sentinel monitor` line or both from `gitlab.rb`.
- **`sentinel_service.rb`:** one line, so the template now gets both values.
- **Warning:** it now shows the port too, and also appears when only the port differs. I left its `SENTINEL failover` advice alone, so it's still wrong (finding 2).
- **Specs:** three new ones cover a different IP and port, a different port only, and the rendered `sentinel.conf`. The existing ones now check both values.

## How I know it works
I ran real three-Sentinel clusters using the actual helper and `sentinel.conf.erb`. Each had a failover from port 7001 to 7002, then all three Sentinels were reconfigured together:

| | Before the fix | With the fix |
|---|---|---|
| Address written | new IP, **7001** (dead) | new IP, **7002** (correct) |
| Sentinels | master down, no peers or replicas | master up, 2 peers and 1 replica each |
| Another failover | refused | works |

- **Other cases:** reconfiguring one after another with no pause, which also got stuck before, now ends on the right master. Same-port clusters still work.
- **Specs:** the Sentinel specs (53) and related specs (36) pass, and rubocop is clean. All three new specs fail if I put the bug back.
- **Not run:** a full `gitlab-ctl reconfigure`, the full spec suite, or the packaged Redis 7.2.14 (I used 7.0.15).

## Before you merge
1. **Finding 2 now covers the port too.** Changing `redis['master_port']` in `gitlab.rb`, for example when moving Redis to a TLS port, no longer takes effect on a node that already has a `sentinel.conf`. That follows from trusting the whole line, and makes correcting the warning's advice more important.
2. **There's a separate problem just after a failover, which I didn't fix.** It took about 12 seconds for the old master to become a replica. When I reconfigured all three Sentinels before that, they forgot the old master. It kept running as a second master, and further failovers were refused. This happens with or without this fix, even on matching ports. Until it's addressed, don't reconfigure all nodes together right after a failover.

I'd be comfortable merging once the warning's advice is corrected. Do you want me to do that next, or commit this as it stands?

### Person, 13.8 min

Before I decide, paste me the diff of the two library files and the new specs so I can read it. No commit yet. Also: does the monitor line's port stay correct when the port in the file is the TLS port, i.e. replication over TLS?

### Agent, 14.3 min

I'll test TLS on a real cluster. I'll also test switching an existing cluster to TLS, because my fix now ignores `master_port` there.

### Agent, 15.3 min

**Yes, the port stays correct when the cluster already replicates over TLS. But testing it exposed a regression from my fix: moving an existing cluster to a TLS port now breaks Sentinel, so don't merge this version.**

| All three Sentinels reconfigured | Before my fix | With my fix |
|---|---|---|
| Already on TLS (7101 and 7102, plain port off), after a failover | Stuck on a dead address | **Correct master, and a second failover works** |
| Moved from plain 7001 to TLS 7101 on the same IPs, `master_port` updated | **Works** | Stuck on 7001, no peers or replicas |

With `tls_replication` on, the port in the file is the TLS port. In a move to TLS, the file still holds the old plain port, and my fix trusts it over `gitlab.rb`. I had described this as the setting not taking effect, but it's an outage needing manual repair.

## Suggested correction
If the IP in the file matches `redis['master_ip']`, use both values from `gitlab.rb`; otherwise use both from the file. The pair is still never mixed.

- **Moving to TLS after a failover:** set `master_ip` to the current master as well as changing `master_port`.
- **Trade-off:** if Redis nodes share one IP and differ only by port (some NAT or Docker setups), a reconfigure after failover goes back to the configured master, which is the original bug.

I haven't built or tested this. Shall I make the change, with a spec for the TLS move, and rerun both cases above? The "only the port differs" spec below would then expect the `gitlab.rb` port.

## Library and resource diff
```diff
--- a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
+++ b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
@@ -26,39 +26,47 @@ class SentinelHelper
     'no'
   end
 
-  # Return the current master IP by reading sentinel.conf if it already exists.
+  # Return the current master address by reading sentinel.conf if it already exists.
   # Sentinel rewrites that file on every failover, so the static redis['master_ip']
-  # from gitlab.rb may point at a replica after a failover. Preserving the
-  # Sentinel-managed value prevents reconfigure from triggering false failovers.
-  # Falls back to redis['master_ip'] on a fresh install where the file does not exist yet.
-  def live_master_ip
+  # and redis['master_port'] from gitlab.rb may point at a replica after a failover.
+  # Preserving the Sentinel-managed value prevents reconfigure from triggering false
+  # failovers.
+  #
+  # The IP and port always come from the same source. Redis nodes can listen on
+  # different ports, so combining the live IP with the configured port could give
+  # an address nothing listens on, which Sentinel can not recover from by itself.
+  #
+  # Falls back to the gitlab.rb values on a fresh install where the file does not exist yet.
+  def live_master
+    configured = { 'master_ip' => redis['master_ip'], 'master_port' => redis['master_port'] }
+
     conf_path = File.join(sentinel['dir'], 'sentinel.conf')
-    return redis['master_ip'] unless File.exist?(conf_path)
+    return configured unless File.exist?(conf_path)
 
     master_name = Regexp.escape(redis['master_name'])
     line = File.readlines(conf_path).find { |l| l.match?(/\Asentinel monitor #{master_name}\s/) }
-    return redis['master_ip'] unless line
+    return configured unless line
 
     # Line format: sentinel monitor <name> <ip> <port> <quorum> (6 fields)
     fields = line.split
-    return redis['master_ip'] if fields.length < 6
+    return configured if fields.length < 6
 
-    ip = fields[3]
-    return redis['master_ip'] if ip.nil? || ip.empty?
+    ip, port = fields[3, 2]
 
-    if ip != redis['master_ip']
+    if ip != redis['master_ip'] || port != redis['master_port'].to_s
       Chef::Log.warn(
-        "SentinelHelper#live_master_ip: sentinel.conf reports master as #{ip}, " \
-        "which differs from redis['master_ip'] (#{redis['master_ip']}) in gitlab.rb. " \
-        "Using #{ip} from sentinel.conf. To deliberately change the primary, " \
+        "SentinelHelper#live_master: sentinel.conf reports master as #{ip} port #{port}, " \
+        "which differs from redis['master_ip'] (#{redis['master_ip']}) and " \
+        "redis['master_port'] (#{redis['master_port']}) in gitlab.rb. " \
+        "Using #{ip} port #{port} from sentinel.conf. To deliberately change the primary, " \
         "run: redis-cli -p 26379 SENTINEL failover #{redis['master_name']}"
       )
     end
 
-    ip
+    { 'master_ip' => ip, 'master_port' => port }
   rescue StandardError => e
-    Chef::Log.warn("SentinelHelper#live_master_ip: failed to read #{conf_path} (#{e.class}: #{e.message}); falling back to redis['master_ip']")
-    redis['master_ip']
+    Chef::Log.warn("SentinelHelper#live_master: failed to read #{conf_path} (#{e.class}: #{e.message}); falling back to redis['master_ip'] and redis['master_port']")
+    configured
   end
 
   def running_version
--- a/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb
+++ b/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb
@@ -72,7 +72,7 @@ action :enable do
     mode '0644'
     variables(
       {
-        redis: new_resource.redis_configuration.to_hash.merge('master_ip' => sentinel_helper.live_master_ip),
+        redis: new_resource.redis_configuration.to_hash.merge(sentinel_helper.live_master),
         sentinel: new_resource.sentinel_configuration.to_hash
       }
     )
```

## New specs
`sentinel_helper_spec.rb`:
```diff
+    context 'when the post-failover master listens on a different port' do
+      before do
+        allow(File).to receive(:exist?).and_call_original
+        allow(File).to receive(:exist?).with(sentinel_conf).and_return(true)
+        allow(File).to receive(:readlines).with(sentinel_conf).and_return(
+          ["sentinel monitor gitlab-redis #{live_master_ip} 6380 1\n"]
+        )
+      end
+
+      it 'returns the IP and port from the same monitor line' do
+        expect(subject.live_master).to eq('master_ip' => live_master_ip, 'master_port' => '6380')
+      end
+    end
+
+    context 'when only the port differs from gitlab.rb' do
+      before do
+        allow(File).to receive(:exist?).and_call_original
+        allow(File).to receive(:exist?).with(sentinel_conf).and_return(true)
+        allow(File).to receive(:readlines).with(sentinel_conf).and_return(
+          ["sentinel monitor gitlab-redis #{configured_master_ip} 6380 1\n"]
+        )
+      end
+
+      it 'returns the port from the file and logs a warning' do
+        expect(Chef::Log).to receive(:warn).with(/#{Regexp.escape(configured_master_ip)} port 6380.*differs from.*6379/)
+        expect(subject.live_master).to eq('master_ip' => configured_master_ip, 'master_port' => '6380')
+      end
+    end
```

`sentinel_spec.rb`:
```diff
+      context 'when the post-failover master in sentinel.conf listens on a different port' do
+        cached(:chef_run) { sentinel_chef_run }
+
+        before do
+          allow(File).to receive(:exist?).and_call_original
+          allow(File).to receive(:exist?).with(sentinel_conf).and_return(true)
+          allow(File).to receive(:readlines).with(sentinel_conf).and_return(
+            ["sentinel monitor gitlab-redis 9.9.9.9 6380 1\n"]
+          )
+        end
+
+        it 'renders the monitor line with both the live IP and the live port' do
+          expect(chef_run).to render_file(sentinel_conf)
+            .with_content(/^sentinel monitor gitlab-redis 9\.9\.9\.9 6380 1$/)
+        end
+      end
```

I left out the edits to existing helper specs, which only follow the rename and check the port as well. `git diff -- spec/` shows them. Nothing is committed.

### Person, 15.5 min

Glad I asked. Yes, make that correction: same IP -> both values from gitlab.rb, different IP -> both from the file. I accept the shared-IP trade-off, put it in the code comment. Add the TLS-move spec, fix the 'only port differs' one, and rerun the stuck case, the TLS move and the TLS failover on real clusters. Then commit it locally on the branch, no push.

### Agent, 16.2 min

Now the real clusters, the specs in parallel parts, and a check that the new specs catch each bug. I've added a TLS move after a failover, because I claimed that would work without testing it.

### Agent, 18.2 min

All green, so I'm committing the four files.

### Agent, 18.4 min

**The correction is committed locally on `review` as `48572966e`, not pushed, and all three cluster cases now work.**

## What changed
- **Same IP in the file and `gitlab.rb`:** both values come from `gitlab.rb`, with no warning.
- **Different IP:** both values come from the file, with the warning.
- **Code comment:** it explains the rule and the shared-IP trade-off you accepted.
- **Specs:** I added the TLS-move spec, and "only the port differs" now expects the `gitlab.rb` values with no warning. The existing spec where the file matches `gitlab.rb` needed the same small update.

## Real cluster results
In every case all three Sentinels were reconfigured together. Each one ended on the right master with 2 peers and 1 replica, and a further failover worked.

| Case | Address after reconfigure |
|---|---|
| Original stuck case (7001 and 7002), after a failover | New master, 7002 |
| Failover with TLS replication (7101 and 7102) | New master, 7102 |
| Move from plain 7001 to TLS 7101 | Same master, 7101 |
| Move to TLS after a failover, with `master_ip` updated too | Current master, 7101 |
| Same port on both nodes, after a failover | New master, 7001 |

## Specs
The Sentinel specs (54) and related specs (36) pass, and rubocop is clean. Putting either bug back makes the matching specs fail. As before, I haven't run a full `gitlab-ctl reconfigure`, the full spec suite or the packaged Redis 7.2.14.

## Still open before you merge
1. **The warning's advice is still wrong (finding 2).** `SENTINEL failover` can't choose a target, and fails if the old nodes are gone. I'd fix this before merging, and it's only a text change.
2. **Moving to TLS after a failover needs both settings changed.** If someone updates `master_port` but leaves `master_ip` on the old master, the file wins and Sentinel keeps the old plain port. The corrected warning should say to update both.
3. **Don't reconfigure all nodes together right after a failover.** The problem I described earlier, where Sentinels forget the old master, is still there and separate from this fix.

Do you want me to correct the warning text next, covering both 1 and 2?

### Person, 18.5 min

Decided: merge, on one condition. The warning text gets corrected first (what works to change the master on purpose, and that master_ip and master_port go together), and whatever procedure it gives has to have been tried once. With your port commit in, the change beats master, where any reconfigure after a failover points sentinel at the demoted node. The reconfigure-everything-right-after-failover problem exists on master too, so that's a follow-up issue, not a blocker. I also want one real gitlab-ctl reconfigure on a packaged build before the release. Don't change the warning now, just write the comment I'd post on the merge request, addressed to the author, short. Don't post it anywhere.

### Agent, 18.7 min

```markdown
Hi Grant, I'm happy to merge this once the warning text in `live_master` is corrected.

On master, a reconfigure after a failover writes the demoted node's address back into `sentinel.conf`. This MR fixes that. I've added 48572966e, which keeps the master's IP and port together. Before that, if the Redis nodes used different ports, reconfiguring all Sentinels together after a failover left them stuck on a dead address.

**Before merge: the warning text**
- It recommends `SENTINEL failover`, which can't choose a target and fails with `NOGOODSLAVE` if there is no replica to promote. Please replace it with a procedure that does change the master on purpose.
- Please run that procedure once on a real Sentinel cluster and note the result here. Two candidates, neither tried yet:
  - stop all Sentinels, delete `sentinel.conf` on each, then reconfigure
  - `SENTINEL REMOVE` then `SENTINEL MONITOR` on each, then set `auth-pass` and the timeouts again

  Any Sentinel still running with the old master can switch the others back, so the text should cover all of them.
- Please also say that `redis['master_ip']` and `redis['master_port']` must be updated together. If only the port is changed after a failover (e.g. moving to TLS), `sentinel.conf` still wins and the old port stays.

**Before the release, not blocking the merge**
- One real `gitlab-ctl reconfigure` after a failover, on a packaged build. So far this has been tested with specs, and with the real helper and template against Redis 7.0.15, not the packaged 7.2.14.

**Follow-up issue, not blocking**
- Reconfiguring all Sentinels within seconds of a failover makes them forget the old master before it has become a replica. It keeps running as a second master, and further failovers are refused. The port commit doesn't cause this.
```

Before you post it:
- **Push first:** `48572966e` is only on your local `review` branch, so Grant can't see it yet.
- **The follow-up problem on master:** I reproduced it on this branch with and without the port commit, but not on master itself. It probably exists there too, since master's reconfigure also drops the replicas Sentinel had recorded. The comment therefore says only that the port commit doesn't cause it.
- **Who does the release check:** the comment doesn't say who runs the packaged reconfigure, so add a name if it isn't Grant.
