# Weekly tasks

Leaf-specific maintenance tasks for Step 5 of `/tend-ci-runner:weekly`. Run the
interface sweep before dependency maintenance.

## Interface sweep

Run `/ui-sweep` following its **Reconcile** route: turn reproduced defects into tested
repairs, and leave design judgments in the run report.

## Test tier budgets and macOS caps

Keep every test directory within its runtime budget and keep the scheduled macOS jobs
below their deadlines in `.github/workflows/ci.yaml`: `test-macos`'s `gtimeout` cap and
`test-macos-e2e`'s Playwright `--global-timeout`. Tests unreached when either fires go
without a macOS run.

- **Per-test tier budgets.** Read the latest finished daily `ci` run
  (`gh run list -w ci -e schedule`): its `test` summary lists tests over budget
  (`leaf-dev suite profile`). Ignore a single slow run (contention); once a test is
  over budget in two daily runs, speed it up, or move it to `tests/journeys/` (a server
  test takes the `integration` tag instead; `server/AGENTS.md`, "Conventions"). Open one
  pull request for the moves, listing each test and its times.
- **macOS caps.** Moving tests adds to `tests/journeys/`, which has no per-test budget;
  its budget is these deadlines. For `test-macos`, check the job's duration against
  its cap and run `leaf-dev suite profile` on its `pytest-results-*` artifact. For
  `test-macos-e2e`, check the Playwright step's duration against its deadline; moving
  tests from Python to TypeScript grows it. When either nears its deadline, open one
  pull request cutting repeated setup (such as per-test browser launches) and cases
  `tests/AGENTS.md` lets go (**Removing a test another covers**; **Fixtures** on
  second-engine cases), naming the worker-minutes saved and coverage given up per cut.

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
