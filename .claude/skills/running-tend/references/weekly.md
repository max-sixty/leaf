# Weekly tasks

Leaf-specific maintenance tasks for Step 5 of `/tend-ci-runner:weekly`. Run the
interface sweep before dependency maintenance.

## Interface sweep

Run `/ui-sweep` following its **Reconcile** route: turn reproduced defects into tested
repairs, and leave design judgments in the run report.

## Backlog review

Keep the `backlog` and `etc` queues stating only work that remains. Check each open
issue in them against current `main` and the upstream releases it names:

- **Settled.** Close an issue that a merged change finished, or whose premise no longer
  holds, naming the change or the code that shows it.
- **Changed.** When its stated trigger has fired, or a fact it rests on has moved (a
  pin, a cited path, a measured count), comment with what changed and what that means
  for the work. Assign `max-sixty` when the next step needs their decision (**Asking the
  maintainer** in `../SKILL.md`).
- **Still valid.** Post nothing.

Build nothing here; implementing a backlog item stays with local sessions and
`/fan-out-backlog`. Skip an issue whose latest bot comment already reports the same
change.

## Test tier budgets and `test-macos` cap

Keep every test directory within its runtime budget and keep the scheduled `test-macos`
job below its `gtimeout` cap in `.github/workflows/ci.yaml` (tests unreached when the
cap fires go without a macOS run).

- **Per-test tier budgets.** Read the latest finished daily `ci` run
  (`gh run list -w ci -e schedule`): its `test` summary lists tests over budget
  (`leaf-dev suite profile`). Ignore a single slow run (contention); once a test is
  over budget in two daily runs, speed it up, or move it to `tests/e2e/journeys/` (a server
  test takes the `integration` tag instead; `server/AGENTS.md`, "Conventions"). Open one
  pull request for the moves, listing each test and its times.
- **`test-macos` cap.** Moving tests adds to `tests/e2e/journeys/`, which has no per-test
  budget; its budget is the scheduled `test-macos` job's `gtimeout` cap. Check that
  job's duration against the cap and run `leaf-dev suite profile` on its
  `test-results-*` artifact. When nearing the cap, open one pull request cutting
  repeated setup (such as per-test browser launches) and cases `tests/AGENTS.md` lets
  go (**Removing a test another covers**; **Fixtures** on second-engine cases), naming
  the worker-minutes saved and coverage given up per cut.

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
