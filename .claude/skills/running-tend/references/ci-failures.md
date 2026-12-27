# CI failures and red tests

Leaf-specific rules for triaging CI failure reports (`tend-ci-failure`), working cause
issues (`tend-ci-cause`), and repairing failing tests, alongside `tests/AGENTS.md` and
`/tend-ci-runner:triage`'s `references/ci-failures.md`.

## Reading `main`'s lanes

A red run on `main` affects whoever pulls next, so treat it as live
(`tests/AGENTS.md`, **Run what the change needs**; every `test` job also runs
`pnpm run check`).

- **Two workflows.** `main-suite` runs `ci`'s `test` and sharded `test-e2e` jobs on
  `main`'s tip every four hours. `ci`'s daily run executes every one of its tests plus
  `journeys`, `nightly`, `test-macos`, sharded `test-macos-e2e`, `test-firefox`, sharded
  `test-firefox-e2e`, and `dev-tests`. When both reports need diagnosis, `main-suite`'s
  owns the failures it shows; the daily report diagnoses only the rest, linking the
  other report and its causes. A `test-firefox` failure reproduces with
  `--browser firefox` on its node id.
- **Cancellation vs timeout.** A `test` job that held a runner and still ended cancelled
  hit its timeout and is a failure. One with `runner_id` 0 was replaced while it waited.
- **Artifacts.** Each `ci` run uploads JUnit results and the pictures each failing
  browser test lists in its log (`gh run download <run> -p 'pytest-results-*'` puts
  them under each artifact's `screens/`). A failing Playwright test has a folder of its
  own under `playwright/`, with its trace, a screenshot and each served page's log.
  `nightly`-tier tests run only on the daily schedule (`gh run list -w ci -e schedule`).

## Choosing the right repair

Fix the durable cause rather than patching one occurrence.

- **Check repair history first.** Search issues and merged pull requests by the test's
  function name and read the diagnoses and repairs they link:

  ```bash
  gh issue list --state all --limit 100 --search "<test function>" \
    --json number,title,labels,closedByPullRequestsReferences
  gh pr list --state merged --limit 100 --search "<test function>"
  ```

  If the test keeps failing, compare what each failure caught and what each repair
  changed. Where a deeper fix in the test or product code would end the recurring
  failures, make it instead of patching this instance again (`tests/AGENTS.md`,
  **Failing tests**; `AGENTS.md`, **Fix the underlying issue**).

- **Preserve settled intent.** Read the breaking change's intent per `tests/AGENTS.md`,
  **Failing tests**. A repair that keeps that intent needs no confirmation issue; ask
  the author only about cases the intent left open. A repair that gives up intent, or
  was chosen where the evidence left it uncertain, needs the issue **Weigh intent and
  interface when a test goes red** in `/tend-ci-runner:fix-a-bug` describes. Say in it
  what remains uncertain, and proceed without waiting for an answer.
- **Find the introducing pull request.** A `tend-ci-cause` issue records the first
  failing `ci` run and commit (`journeys`, `test-macos`, `test-macos-e2e`,
  `test-firefox`, and `test-firefox-e2e` run only nightly, so the introducing PR usually
  passed PR CI). Search PRs merged since the last passing run —
  and earlier for intermittent failures — using `git bisect run` over the test's node
  id when the range is wide. Link that PR in the fix's description with the author's
  intent and why the repair changes the code or the test.

## Environments the sandbox cannot run directly

- **Website verification.** The sandbox lacks Docker; dispatch the non-deploying
  `verify-website` workflow per `worker/README.md`, **Local development**.
- **macOS-only failures.** Reproduce a macOS-only failure by dispatching that test alone
  via `ci`'s `flake` input (`dev/ts/commands/_suite/flake.ts`'s header, covering both
  pytest and Playwright specs). A red dispatch on `main` files a CI failure report, so
  push the fix's base to its own branch and run the "before" dispatch there rather than
  on `main`. Before/after evidence is the base branch failing and the fix branch passing
  every copy in enough copies that the base's failure rate would expect three failures
  (for example, 54 copies for 1 of 18). If dispatch cannot reproduce it, use the failing
  scheduled run as "before" and the next scheduled run on `main` after merge as "after".
  For a `test-macos-e2e` Playwright failure, inspect its trace in the
  `pytest-results-test-macos-e2e-shard-*` artifact.

- **A new user's first run.** The last step of `dev-tests` (`leaf-dev journey
  first-run`) needs Docker too. Its log ends with the command that failed and all it
  printed, for you to follow through `bin/leaf` and the hooks. What a user meets there
  can also change with no commit of Leaf's, in Claude Code's installer or uv's.

## Waiting on a recurrence

This overrides **Retain engineering ownership** in `/tend-ci-runner:fix-a-bug` when
only the next occurrence can advance diagnosis, repair, or verification.

First try reproducing under matching runner load and force each ordering the test could
depend on (`tests/AGENTS.md`, **Races**); if existing logs or artifacts are too thin to
diagnose a recurrence, merge better capture first. Once nothing else can move the
failure forward, close the cause issue (or record the failure in the report's diagnosis
without filing one) rather than leaving an open issue that signals pending work, and
state what you tried and what the next failure should show. The next failed run returns
it to triage. A cause issue covering multiple tests closes once every test is fixed,
owned elsewhere, or waiting on a recurrence.
