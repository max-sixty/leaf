# Weekly tasks

Leaf-specific maintenance tasks for Step 5 of `/tend-ci-runner:weekly`. Run the
interface sweep before dependency maintenance.

## Interface sweep

Run `/ui-sweep` following its **Reconcile** route: turn reproduced defects into tested
repairs, and leave design judgments in the run report.

## Test tier budgets and macOS caps

Keep every test directory within its runtime budget and keep the scheduled `test-macos`
job (`gtimeout`) and `test-macos-e2e` shards (`globalTimeout` in
`.config/playwright.config.ts`) below their deadlines (tests unreached when a deadline
fires go without a macOS run).

- **Per-test tier budgets.** Read the latest finished daily `ci` run
  (`gh run list -w ci -e schedule`): the Linux `test` and `test-e2e` shard summaries
  list tests over budget (`leaf-dev suite profile`). Ignore a single slow run
  (contention); once a test is over budget in two daily runs, move it to `journeys/` or
  speed it up. Also review `Playwright journeys under 8 s browser/ budget` on `test-e2e`
  for fast journeys that should move up into `browser/`. Open one pull request for the moves, listing each test and its times.
- **macOS caps.** Moving tests adds to `journeys/`, which has no per-test budget; its
  budget is the scheduled `test-macos` (`gtimeout`) and `test-macos-e2e`
  (`globalTimeout`) deadlines. Check those jobs' durations against their deadlines and
  run `leaf-dev suite profile` on their `pytest-results-*` artifacts. When nearing a
  cap, open one pull request cutting repeated setup (such as per-test browser launches)
  and cases `tests/AGENTS.md` lets go (**Removing a test another covers**; **Fixtures**
  on second-engine cases), naming the worker-minutes saved and coverage given up per
  cut.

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
