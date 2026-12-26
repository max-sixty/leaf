### 470 s, chat

Both spec files pass. I'll remove the files I created and do a final status check.

### 483 s, chat

**Don't merge it as is, but it's close.** The code does what it says, and I found no crash in the normal path. The warning text needs correcting first, and you need to decide whether this really closes #9989.

## Fix before merging

**1. Changing `redis['master_ip']` in `gitlab.rb` no longer works, and the warning suggests the wrong fix** (`sentinel_helper.rb:49-56`)

Once `sentinel.conf` exists, its IP always wins. If someone re-IPs the primary or points Sentinel at a new Redis cluster under the same master name, reconfigure keeps the old address. The warning then tells them to run `redis-cli -p 26379 SENTINEL failover <name>`, which has several problems:
- **Dead address:** it failed with `NOGOODSLAVE No suitable replica to promote` when I ran it against a Sentinel monitoring an unreachable master.
- **No choice of primary:** Sentinel picks the replica, so this can't "deliberately change the primary" to a particular node.
- **Wrong command for some setups:** it ignores `sentinel['port']`, password, TLS and Valkey. With a password set, it returned `NOAUTH`.

At minimum, correct the message. For a re-IP, the simplest route is probably to remove `sentinel.conf` on every Sentinel node and reconfigure, but I haven't tested that. This also needs a changelog or docs note, because existing behaviour changes.

## Decide before merging

**2. Reconfigure can still trigger a false failover when it runs on a promoted Redis node**

The patch only covers `sentinel.conf`. On a node configured as a replica, `redis.conf.erb:450` still writes `replicaof <gitlab.rb master_ip>`, and `redis/resources/service.rb` restarts Redis. A promoted node is therefore demoted back to a replica of the old primary.

I simulated this with three Redis 7.0.15 and Sentinel pairs, using the default 10s down-after and 60s failover timeouts. `sentinel.conf` kept the live IP, as this patch does:

| `redis.conf` on the promoted node | Result |
|---|---|
| Has the stale `replicaof` (current behaviour) | Second failover about 30s later, to a third node |
| No `replicaof` (control) | Primary unchanged |

This bug was there before the branch, so the patch doesn't make it worse. But the commit says "Closes #9989" and the code comment says it prevents false failovers. That isn't true when Redis and Sentinel share a node, unless `redis['ha'] = true`, which skips `replicaof`. Either fix it here, or narrow the claim and open a follow-up.

## Minor

- **Hostnames:** if `sentinel.conf` contains a hostname and `use_hostnames` is later turned off, the old hostname is kept. Sentinel then refuses to start (`Can't resolve instance hostname`). Previously an IP in `gitlab.rb` would have fixed this.
- **Port:** the IP comes from `sentinel.conf` but the port still comes from `gitlab.rb`. They won't match if nodes use different ports or the primary's port changed.
- **Tests:** the "same master IP as gitlab.rb" context repeats the setup of the "configured master" one, so they could be merged.

## How much it helps

When I reconfigured only Sentinel on one node using the old code, it relearned the right primary from its peers within about a second. The patch should matter most when peers can't correct it, such as when all Sentinels are reconfigured together or the old primary is down. I didn't test those cases.

## Checks

- Both changed spec files pass (32 and 18 examples), and Rubocop is clean on the four changed files.
- `chefspec` and `fauxhai-chef` weren't installed, so I used temporary RubyGems copies, not the git revisions pinned in your lockfile. Confirm the pipeline is green too.
- I didn't run the full test suite, a real package install or Valkey.

If you need to merge today, the smallest route is to fix the warning, change "Closes" to "Related to", and open a follow-up for `redis.conf`. I can make the warning change if you'd like.
