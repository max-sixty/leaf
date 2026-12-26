### 103 s, chat

I'll run the slow specs in parallel in the background while I read the surrounding code.

### 155 s, page sentinel-master-review~index.html

Sentinel master review
Should the Sentinel master fix be merged?
No verdict yet. I'm running the specs and trying the change against real Redis and Sentinel processes; the verdict waits for both.
What it sets out to do
Redis fails over and Sentinel promotes a replica. Someone then runs gitlab-ctl reconfigure. Today that writes the old master's address from gitlab.rb back into sentinel.conf. The branch reads the address already in sentinel.conf and keeps it (issue 9989).
What the verdict waits for
Sentinel and Redis specs, and RuboCop
A real failover, then both versions of sentinel.conf
The change

### 164 s, ADDRESS

first on the terminal

### 172 s, chat

I'll put the change up for reading now, and test it against real Redis at the same time.

### 179 s, chat

The change is up to read, no verdict yet: http://127.0.0.1:39531/…/?t=…

### 253 s, chat

That run is invalid: over loopback the replica registered as 127.0.0.1, so both nodes shared one address. I'll rerun it with each node announcing its own IP, as GitLab's `announce_ip` does.

### 331 s, chat

Useful, but I reconfigured before the old master had been demoted, which skews the all-at-once cases. I'll wait for the demotion and rerun.

### 416 s, chat

The replay is clean now. One neighbouring path is left: `redis.conf` on the promoted node, which this branch doesn't touch.

### 536 s, page sentinel-master-review~index.html

The Sentinel fix works, but correct two things before merging
After a failover, gitlab-ctl reconfigure no longer points Sentinel back at the old master. But the branch also ignores a deliberate change of redis['master_ip'], and the command it tells the operator to run doesn't make that change. It also keeps the live address but not its port.
Merge this branch today?
I recommend correcting the warning and the port first: both are small edits to the lines this branch adds. If you pick that, I'll make them with specs and leave them uncommitted for you to read. Either other pick starts nothing; I won't merge or push.
What someone does
master
This branch
Reconfigures all Sentinels together after a failover
All three follow the old master, now a replica, and start a failover that aborts
All three keep the right master
Reconfigures them one at a time
Each starts wrong; the other Sentinels correct it
Right throughout
Sets a new master_ip and reconfigures all
Sentinel follows the new address
Ignored, with a warning that gives the wrong command
Reconfigures all together, with Redis nodes on different ports
Wrong: old master's address
Still wrong: new address with the old port, where nothing listens
Merge as it is
The failover fix lands today. Anyone moving Redis to a new address has to find out for themselves how to make Sentinel follow.
Correct the warning and port, then merge
The warning gives steps that work, and the port is kept with the address. master_ip is still ignored once Sentinel has a master.
Hold until redis.conf is covered too
Waits for a wider fix to the older fault below. Until then, the all-together case stays broken.
What to correct
1. A changed master_ip is ignored, and the advice doesn't help
You move Redis to a new machine, set redis['master_ip'] to it and reconfigure. Sentinel stays on the old machine. The warning says to run SENTINEL failover, which can only promote a replica Sentinel already knows. In my run gitlab.rb said 127.0.0.3, and the command moved the master from 127.0.0.2 to 127.0.0.1.
What did work: run SENTINEL REMOVE gitlab-redis on every Sentinel, then reconfigure. With no monitor line left, the branch falls back to gitlab.rb. The warning should say that. Its bare redis-cli -p 26379 also assumes the default port and no Sentinel password or TLS.
Promotes an existing replica; it can't select the address in gitlab.rb.
2. The live address is paired with the configured port
This matters only where Redis nodes use different ports. Sentinel had recorded 127.0.0.2:21251; the branch wrote 127.0.0.2:21250. With all three reconfigured together, they marked the master down and hadn't recovered after 38 seconds. One at a time, they corrected each other. The port is the next field on the line already being read.
master_port still comes from gitlab.rb.
An older fault the branch leaves in place
Reconfigure the promoted node itself, and Redis has the same problem Sentinel had. If that node is configured as a replica, redis.conf gets replicaof with the old master's address again, and a running Redis is restarted. In my two-node run both nodes then became replicas of each other and there was no master for the 40 seconds I watched, on master and on this branch alike.
So this merge doesn't make reconfigure safe everywhere after a failover. That deserves its own issue. The line is in redis.conf.erb:450, switched on in redis/resources/service.rb:53. Setting redis['ha'] = true leaves it out.
What I ran
Specs for the Sentinel helper, Sentinel library, Sentinel recipe and Redis recipe: 111 examples, no failures. RuboCop is clean on the four changed files. I didn't run the rest of the suite or build a package.
Real failovers with two Redis nodes and three Sentinels, using the branch's own helper and template. This was Redis 7.0.15 on one machine; the package ships 7.2.14. I shortened Sentinel's timeouts and restarted the processes directly rather than through gitlab-ctl.
Smaller points
The warning goes through Chef::Log.warn. LoggingHelper.warning, which this resource already uses, also records the message for the end of the reconfigure output, where an operator is likelier to see it.
Sentinel adds its own lines to sentinel.conf, so reconfigure still rewrites the file and restarts Sentinel, as before.
Nothing in the docs says that master_ip now applies only until Sentinel has a master. The template comment in gitlab.rb.template would be the place.
The whole change

### 554 s, page sentinel-master-review~index.html

Reconfigure the promoted node itself, and Redis has the same problem Sentinel had. If that node is configured as a replica, redis.conf gets replicaof with the old master's address again (confirmed by rendering the recipe on this branch), and a running Redis is restarted. In my two-node run both nodes then became replicas of each other and there was no master for the 40 seconds I watched, on master and on this branch alike.

### 559 s, chat

The review is ready, and I'd make two small corrections before you merge: http://127.0.0.1:39531/…/?t=…

The failover fix itself works in real Redis and Sentinel runs. However, the branch now ignores a deliberate `redis['master_ip']` change, and the command its warning gives doesn't make that change. It also keeps the live master's address without its port. The page asks whether to merge as is, correct those first or hold. If you choose the corrections, I'll make them with specs and leave them uncommitted.

- **Not fixed by this branch:** reconfiguring the promoted Redis node itself can still leave the cluster with no master. That fault is already on `master`.
- **Limits of my testing:** the related specs and RuboCop pass, but I didn't run the full suite or build a package. The live runs used Redis 7.0.15 on one machine, not the packaged 7.2.14.
