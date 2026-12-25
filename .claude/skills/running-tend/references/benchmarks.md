# Review-runs: benchmark costs that grow

Root `AGENTS.md`, **Responsiveness**, bounds how fast page load and input work may grow
with page size. The daily scheduled `ci` run's `bench` job measures those costs without
failing CI, so `tend-review-runs` weighs the report instead of a hard cutoff.

Read the latest scheduled `ci` run (`gh run list -w ci -e schedule`): its
`bench-report-*` artifact holds the browser, documents, Firefox, and server tables,
their fitted growth (`n^k`), and functions over limit (`dev/leaf_dev/commands/bench.py`'s
header defines the readings, growth limits, and runner-sensitive timings). Artifacts stay
available for 30 days; `dev/bench/data.js` on `gh-pages` tracks 64-section CPU and
`shown` history.

Compare the newest run against the run before it:

- **Counts and server CPU (over-limit readings).** Browser counts barely shift with
  runner speed, and server paths (`--read server`) fit growth on Bun process CPU time;
  a new reading flagged with `(> n^limit)` points to commits since the prior run.
- **Firefox CPU.** Firefox reports only CPU (no growth fits); treat a reading that more
  than triples per page doubling as over limit.
- **Same-size timings.** A timing that rises at the same size by more than runner noise
  across several runs is an issue, except a browser rise where a step of the Effect
  move landed between the runs compared: root `AGENTS.md`, **Responsiveness**, holds
  those steps only to growth.

When a run adds a new over-limit reading, open an issue naming the reading, its growth,
the listed functions, their values per size, the runs compared, and the commits between
them. Keep pre-existing standing over-limit readings together in one issue rather than
one per reading; if an open issue already tracks a cost, add only what it lacks,
skipping `backlog` and `etc` issues. Record the runs compared in the `review-runs`
summary whether or not anything grew.
