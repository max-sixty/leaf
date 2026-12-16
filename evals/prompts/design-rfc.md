# Subject: webhook retry store — architecture decision review

Make me a design review page for replacing our webhook retry queue before we start
building. I need to understand why the current table melts down during downstream
outages, compare the three options side by side on latency, replay behavior, operational
footprint, and code cost, and record which option we should build — plus whether to run
a 10% shadow-traffic gate first. This is a planning review; recording my pick does not
start implementation.

## What breaks today

Every failed merchant webhook is inserted into `webhook_retries` in our primary Postgres
database (`checkout-db`, 16 vCPU, shared with order writes). A 12-worker pool polls
`WHERE next_attempt_at <= now() ORDER BY next_attempt_at LIMIT 200 FOR UPDATE SKIP LOCKED`
every 500 ms.

Normal traffic is 450 retries/sec (~39M/day). During last month's two-hour payment-partner
outage, retries backed up to 3.4M pending rows:

- **t = 0 min:** Partner returns HTTP 503; retry backlog starts growing at ~470 rows/sec.
- **t = 22 min:** Autovacuum falls behind on `webhook_retries`; dead tuples pass 1.9M and
  index bloat hits 3.8×.
- **t = 41 min:** Poll query plan flips from index scan to bitmap heap scan; retry p99
  jumps from 14 ms to 620 ms.
- **t = 65 min:** Shared IOPS saturate `checkout-db`; checkout write p99 rises from 28 ms
  to 310 ms (user-visible slowdown).
- **t = 120 min:** Partner recovers; draining 3.4M rows takes 54 minutes and requires a
  manual `VACUUM FULL` window afterward.

## The three candidates

Benchmarks ran on a staging clone of `checkout-db` replaying the 2-hour 3.4M-row outage
profile alongside synthetic checkout writes (2,200 writes/sec).

| Metric / property                  | A · Partitioned Postgres table | B · Redis Streams (`XADD`/`XAUTOCLAIM`) | C · S3 segments + SQLite spool worker  |
| ---------------------------------- | ------------------------------ | --------------------------------------- | -------------------------------------- |
| Steady-state enqueue p99           | 11 ms                          | 2.4 ms (AOF everysec) / 95 ms (always)  | 18 ms                                  |
| Checkout write p99 during outage   | 74 ms (down from 310 ms)       | 29 ms                                   | 28 ms                                  |
| 3.4M-row outage drain time         | 31 min                         | 9 min                                   | 14 min                                 |
| Minimum retry delay                | 500 ms                         | 100 ms                                  | 600 ms (segment flush interval)        |
| Durability under single-node crash | Full ACID (WAL)                | Drops up to 1 s under `everysec`        | Full (fsynced spool + S3 PUT)          |
| Monthly infra delta                | $0 (existing primary)          | +$640 (3-node HA Redis, 16 GB RAM)      | +$95 (S3 + 2 stateless workers)        |
| Estimated code cost                | ~180 LOC · 2 migrations        | ~620 LOC · 1 new service dependency     | ~1,400 LOC · new worker + spool format |

## Candidate details and open risks

- **Option A — Hourly time-partitioned Postgres table (drop old partitions instead of
  vacuuming).** Eliminates dead-tuple bloat completely by rotating hourly partitions and
  dropping drained partitions in O(1). Keeps transactions atomic with order creation and
  adds zero new infrastructure. **Risk:** Replay traffic still shares primary disk IOPS
  with `checkout-db`; if daily volume triples, checkout p99 climbs back above 150 ms.
- **Option B — Redis Streams retry queue.** Completely isolates `checkout-db` and drains
  the 2-hour backlog in 9 minutes. **Risk:** Exceeding 4 GB pending payloads forces either
  eviction or spilling to disk; enabling `appendfsync always` to match Postgres durability
  pushes enqueue p99 to 95 ms. Adds a stateful HA Redis cluster to page on-call for.
- **Option C — S3 immutable retry segments with a local SQLite spool worker.** Isolates
  `checkout-db` completely at low infra cost and handles multi-day outages without memory
  caps. **Risk:** Highest code and maintenance cost (~1,400 LOC, custom segment cursor
  state, new worker deployment) and 600 ms minimum retry floor.

## Recommendation and rollout question

We lean toward **Option A** if we expect retries to stay under 2× current volume for the
next 12 months, or **Option C** if we want permanent IOPS isolation from `checkout-db`
now without operating HA Redis. Any of the three options can optionally run behind a 10%
shadow-traffic dual-write for one week before cutover (adds ~90 LOC and 1 week of
schedule, catches serialization and drain-order bugs before merchant impact).
