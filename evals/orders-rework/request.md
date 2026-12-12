# Subject: rework the orders database dashboard

`board.png` in your working directory is the dashboard I keep open for our production
orders database. It works, but it doesn't look great. Make me a better one.

The orders store is Postgres in eight shards, `s0` to `s7`, each a primary and one replica,
behind a router (`orders-router`, 6 pods). Three clients use it: `checkout-api` (24 pods),
`order-events` (a Kafka consumer) and `reports` (a batch job that reads the replicas).
A change stream carries every row change to the warehouse. Backups are pgBackRest, with a
nightly base backup and a weekly restore test.

`readings.json` and `slow-queries.json`, also in your working directory, are what our
poller last wrote. Draw the page from them; we'll connect the poller later, so it needs no
live feed. They're from a later poll than the picture.

- `checkout_*`, `events_lag`, `reports_*`: the three clients. `reports_on_replicas` is the
  share of report queries that run on the shard replicas.
- `router_*`: traffic, latency the router adds, errors, and its connection pool of 960.
- `shard_disk.sN`: disk used, with 7 days of history. Warn at 80%, danger at 90%.
- `shard_lag.sN`: how far the replica is behind, with 30 minutes of history. Warn at 5 s,
  danger at 30 s.
- `cdc_*`: the change stream. `backup_base_age`, `wal_archive_lag` and `restore_test_age`:
  the backups, in seconds.
- `slow-queries.json`: the latest queries over 1 s, newest first.
