# Subject: orders database dashboard

Make me a dashboard for our production orders database, one I keep open through the day.
I want to see how each part is doing, notice when something goes wrong, and look into the
slow queries behind it.

The orders store is Postgres in eight shards, `s0` to `s7`, each a primary and one replica,
behind a router (`orders-router`, 6 pods). Three clients use it: `checkout-api` (24 pods),
`order-events` (a Kafka consumer) and `reports` (a batch job that reads the replicas).
A change stream carries every row change to the warehouse. Backups are pgBackRest, with a
nightly base backup and a weekly restore test.

`readings.json` and `slow-queries.json` in your working directory are what our poller last
wrote. Draw the page from them; we'll connect the poller later, so it needs no live feed.

- `checkout_*`, `events_lag`, `reports_*`: the three clients. `reports_on_replicas` is the
  share of report queries that run on the shard replicas.
- `router_*`: traffic, latency the router adds, errors, and its connection pool of 960.
- `shard_disk.sN`: disk used, with 7 days of history. Warn at 80%, danger at 90%.
- `shard_lag.sN`: how far the replica is behind, with 30 minutes of history. Warn at 5 s,
  danger at 30 s.
- `cdc_*`: the change stream. `backup_base_age`, `wal_archive_lag` and `restore_test_age`:
  the backups, in seconds.
- `slow-queries.json`: the latest queries over 1 s, newest first.

You watch this dashboard with me, and you've found one problem. `s5`'s replica lag passes
30 s while the `reports` job runs its revenue rollup there, so anything that reads `s5`'s
replica sees old orders. Put what you found on the dashboard, with the choice I have:
move report queries to the warehouse copy, which you recommend, or leave them on the
replicas.
