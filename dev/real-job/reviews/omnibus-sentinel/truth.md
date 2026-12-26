# What was wrong with `omnibus-sentinel`

GitLab's omnibus-gitlab, merge request !9568, merge base `36760fa18bb4`, head `93ea73742691`.
Merged on 2026-08-03 and reverted by !9772 on 2026-09-16. Written before any run, from the
later history and from running the change. "Ran" says that the fault was shown here:
`truth_spec.rb` renders the files with the project's own ChefSpec, and `split.sh` plays the
change's rendering on real Sentinels (Redis 7.0.15).

What the change does, correctly told: `gitlab-ctl reconfigure` renders `sentinel.conf` from a
template. Before, its `sentinel monitor` line always took `redis['master_ip']` from
`gitlab.rb`, so a reconfigure after a failover pointed Sentinel back at the old master. Now
`SentinelHelper#live_master_ip` reads the address from the existing file's `sentinel monitor`
line and `sentinel_service` passes it to the template. With no file, no matching line, fewer
than six fields or a read error it uses `gitlab.rb`'s. It warns when the two differ.

## Faults

| id | fault | how bad | found by | shown by |
| --- | --- | --- | --- | --- |
| O1 | Only the master's address is kept. The rest of what Sentinel stores in the same file (`config-epoch`, `leader-epoch`, `current-epoch`, `known-replica`, `known-sentinel`) is still thrown away, so the file holds half of one state and half of another. | Blocks the merge: the reason for the revert | !9772 | Ran `truth_spec.rb`, first example: the rendered file has the new address and none of the five. Ran `split.sh`: with Sentinel's own file kept, the old master comes back as a replica. With the file as the change renders it, Sentinel knows 0 replicas, the old master comes back and both servers say `master` |
| O2 | The port isn't kept. The live address is paired with `gitlab.rb`'s `redis['master_port']`, so a master on another port gets an address and port that no server has. | Serious where ports differ, which is rare | running it | Ran `truth_spec.rb`, first example: `10.0.0.2 6380` in the file becomes `10.0.0.2 6379` |
| O3 | A deliberate change of `redis['master_ip']` in `gitlab.rb` has no effect any more on a node that has a `sentinel.conf`. Moving to a new primary, renumbering or recovering at another site all need the file edited or removed by hand, and nothing says so but a log line. | Serious | running it | Ran `truth_spec.rb`, second example: `gitlab.rb` says `10.9.9.9`, the file keeps `10.0.0.1` |
| O4 | The warning's advice is wrong. `SENTINEL failover` lets Sentinel choose the replica, so it can't "deliberately change the primary" to the one in `gitlab.rb`; and the command fixes port 26379 and leaves out the bind address, password and TLS that this same class works out for its own calls (`redis_cli_connect_options`). | Moderate | Sentinel's documentation, reading | Reading |
| O5 | Everything else on the machine still follows `gitlab.rb`: `redis.conf`'s `replicaof`, and whether this node is a master at all. After a failover a reconfigure can write a Redis config that disagrees with the Sentinel config beside it. | Serious together with O1; there before the change, but the change makes the two disagree | !9772 ("conflicts with the Redis roles") | Reading (`redis/resources/service.rb`, `redis.conf.erb:450`), and `split.sh` |
| O6 | A hostname in the old file stays after hostnames are turned off, so the file has a name in `sentinel monitor` and `resolve-hostnames no`, with which Sentinel won't start. The other way round, a name in `gitlab.rb` and an address in the file warn at every reconfigure though nothing is wrong. | Minor | running it | Ran `truth_spec.rb`, third example, for the rendering, and `redis-sentinel` on such a file: "Can't resolve instance hostname", a fatal configuration error |
| O7 | Sentinel still restarts at every reconfigure that rewrites the file, on every node at once if they are run together, since the rendered file never equals the one Sentinel has rewritten. The change's aim, that a reconfigure stops disturbing a cluster, is met only in part. | Moderate; there before the change | reading | Reading (`notifies :restart` in `sentinel_service.rb`) |
| O8 | The tests check only the `monitor` line. No test gives the file Sentinel really writes, with epochs, replicas and peers, and looks at what becomes of them, or a different port. | Moderate, since it hid O1 | the diff | Reading |

Smaller things that are true and not worth holding a merge for: the helper works out the file's
path itself although the resource has `config_path`; two of the new test contexts set up the
same file; no documentation says that `redis['master_ip']` is now only a first value; the
warning goes to Chef's log and not to the notes printed at the end of a reconfigure.

## A right decision

Don't merge as it stands. O1 is reason enough. A mend that keeps the whole of Sentinel's state,
or one that asks the running Sentinel and leaves its file alone, could change that; one that adds
only the port couldn't.
