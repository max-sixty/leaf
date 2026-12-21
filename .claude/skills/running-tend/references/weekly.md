# Weekly tasks

Leaf-specific maintenance tasks for Step 5 of `/tend-ci-runner:weekly`. Run the
interface sweep before dependency maintenance.

## Interface sweep

Run `/ui-sweep` following its **Reconcile** route: turn reproduced defects into tested
repairs, and leave design judgments in the run report.

## Test budgets and the push run's length

A break on `main` is known once the slowest shard of a push run ends, so keep the suite
short enough that this stays under half an hour. Read a finished push run whole:

```bash
gh run list -w ci -b main -e push -s success -L 2 --json databaseId
gh run download <run> -p 'pytest-results-test-[0-9]*' -D .tmp/suite
uv run leaf-dev suite profile .tmp/suite/* --rate 2
```

- **Per-test budgets.** The report lists the tests over their directory's budget.
  Ignore a single slow run (contention); once a test is over budget in two runs, speed
  it up or move it to `tests/journeys/`. Open one pull request for the moves, listing
  each test and its times.
- **The run's length.** `tests/journeys/` has no per-test budget, so its cost shows in
  the shards. When a `test` or `test-firefox` shard nears 30 minutes, open one pull
  request cutting repeated setup (such as per-test browser launches) and cases
  `tests/AGENTS.md` lets go (**Removing a test another covers**; **Fixtures** on
  second-engine cases), naming the worker-minutes saved and coverage given up per cut.
  Adding a shard to the job's matrix in `.github/workflows/ci.yaml` also shortens the
  run, and takes one more of the runners every pull request shares.

## Dependencies

- **Browser bundles on Dependabot PRs.** Dependency automation rebuilds committed
  browser bundles on Dependabot's PR. Check every `*.LICENSES.txt` diff: a package at
  two versions means a split closure (for example, Shiki pins its packages together);
  `pnpm update <package> --no-save` aligns it within its dependant's range. Bump
  `esbuild` by hand when a bundle needs it, and rebuild everything.
- **Dependabot update health.** Check each ecosystem (`npm_and_yarn`, `uv`,
  `github_actions`) via `gh run list --event dynamic` (`<ecosystem> in /. - Update`).
  Fix any failed latest job from its log. If an ecosystem had no run in the past week,
  merge a PR touching `.github/dependabot.yml` to trigger every ecosystem; if none
  starts after that, open an issue asking the maintainer whether Dependabot is paused
  (only an admin can see that state).
- **Weekly `pnpm` pin.** Dependabot cannot bump `packageManager`, so bump it in its own
  PR to the newest release at least `minimumReleaseAge` old:

  ```bash
  pnpm self-update "$(node .github/scripts/mature-pnpm.mjs "$(pnpm config get minimumReleaseAge)")"
  ```

  Skip if nothing changed or an open PR already targets that version; otherwise open or
  update one PR.
