---
name: running-tend
description: Project-specific instructions loaded by tend workflows alongside AGENTS.md.
---

# Running tend — leaf

Run tests in the environment the workflow already prepared. Skip `wt setup`: its system
package installation needs privileges the Tend sandbox lacks.

## Landing

Tend runs in `merge: yolo`, so most pull requests land on Tend's own review and CI.

- **Control-plane approval.** Changes to workflows, Tend's configuration, `CODEOWNERS`,
  or agent instructions require fresh approval from the control-plane owner.
- **Squash descriptions.** GitHub squashes with `PR_TITLE` and `PR_BODY`, so the pull
  request description becomes `main`'s commit message. Hold its claims to the same
  standard as the diff.
- **Inherited CI failures.** Root `AGENTS.md` lets inherited failures pass; confirm the
  failure against current `main` per `/tend-ci-runner:monitor-ci`, record that evidence
  in the review, and land without rerunning (`main`'s own CI failure report carries it).
- **Test-fix pull requests.** Land a test fix once each test it claims to fix failed
  before the change and passes after it (a skipped or deleted test has not passed).
  Because pull request CI runs only the later-tier tests the diff edits, run any other
  claimed later-tier tests yourself (`references/ci-failures.md` covers
  `test-macos`-only evidence). A correct partial fix still merges, with an issue opened
  for what it leaves.

## Reviewing pull requests

Most of Tend's own pull requests land on this review alone, so judge architectural fit
and ongoing cost alongside correctness, applying root `AGENTS.md`'s **Weigh what a
change adds**, **Stage**, **The maintainer decides**, and **Fix the underlying issue**.

### Weighing and review bar

Weigh the change before searching for defects, checking the recent history of the
touched files for repeated patches to the same mechanism, and revisit that weighing
when a defect exposes a cost you missed. On Tend's own pull requests, reporting a bug
in an unwanted addition causes the next push to patch the bug and land the addition;
when the weighing rejects an addition, report the rejection itself as the finding. When
a change adds core complexity whose code cost the maintainer has not approved, leave
the decision with the maintainer (`COMMENT`) instead of approving — an earlier pick of
a look or design made before seeing the code cost does not approve that cost.

Once a change moves Leaf toward a coherent architecture, its claimed path works, and
what it adds justifies its ongoing cost, the review is done. Reserve findings for
architectural seams (including symptom fixes that fail **Fix the underlying issue**'s
deferral condition), cross-runtime invariants, regressions anywhere the change reaches,
misleading public interfaces, instruction or shipped-text defects (`AGENTS.md`, **Where
instructions live**), additions that cost more than they buy, and false or unverified
central claims or tests. Omit bounded edge cases, exhaustive same-pattern cleanup,
minor simplification, and prose or test polish unless they expose one of those
problems.

### Package-interface growth

On another author's pull request, Tend serves as the independent review that root
`AGENTS.md` (**Growing the package interface**) allows. When an addition clears the
bar, state what was added and why nothing smaller works in a one-line `APPROVE` body
(overriding `/tend-ci-runner:review`'s empty-body approval); otherwise withhold
approval with `COMMENT`. Name each addition once: later approvals on the same pull
request that add no new interface use an empty body, and one adding more interface
names only the new growth. On Tend's own pull requests (`author: self`), self-review is
not independent: hold any package-interface growth for the maintainer with `COMMENT`,
and neither push a removal fix nor merge.

### Verification

Verify that the change's central claims hold rather than stopping at a green exit code:

- **Focused checks.** Before approving a product change, select and run focused checks
  per `tests/AGENTS.md`, **Selecting checks**, covering the changed behavior and its
  consumers.
- **Non-vacuous assertions.** A green test shows only that its assertion passes. A
  fixture can reach the asserted result through a second channel, and a loosened check
  can stay green with the fix reverted, and reading misses both. For each assertion the
  pull request adds or rewrites, revert the fix or break the product check it names
  (`tests/AGENTS.md`, **Make a green test non-vacuous**), rerun the test, and report an
  assertion that still passes as a finding. This costs one local run per fix or product
  check reverted, using tests the review already selected.
- **Speed-independent test repairs.** A test fix that only lengthens a wait or
  animation, repeats a gesture, or widens a growing allowlist or tolerance moves the
  odds rather than fixing the race (`tests/AGENTS.md`, **Results do not depend on
  execution speed**, **Test-made noise**). Report it as a finding rather than treating
  it as a smaller diff.
- **Browser startup.** For a change that can alter browser startup, apply
  `browser/AGENTS.md`, **Leaf's interface**, to the head and base profiles from CI.

### Issues a change finishes

An open `backlog` or `etc` issue tells the next session work still remains. Check open
`backlog` and `etc` issues whose subject the change touches, along with pull requests
already naming them, to see what remains:

- When the change leaves nothing left to do — finishing the work, removing the issue's
  premise, or recording a decision against it — link it with `Closes #N`.
- When it finishes only part, link it with `Part of #N` and state what remains,
  downgrading an overclaiming `Closes #N`.

On Tend's own pull request, update the description directly per **Keeping PR titles and
descriptions current** in `/tend-ci-runner:open-pr`. On someone else's, the author owns
the description, so ask in the review body, naming each issue and what remains. The ask
doesn't withhold approval.

## Visual changes and questions

A reader judging a visible change or UI question needs the rendered states, not only
the diff.

- **In review.** A CI repair that changes what a page draws (CSS, layout, or widget
  rendering) names the affected states in its description. Before giving a verdict,
  capture base and head with `uv run leaf-dev stills --state NAME` (see `--help` for
  scheme and viewport, and `dev/leaf_dev/states.py`'s header for when to add a state),
  inspect the crops, and weigh the gain against every state that pays for it. Withhold
  approval without readable captures.
- **In descriptions and replies.** Include before-and-after screenshots for UI changes
  and one image per alternative for design questions (`/developing-leaf`, **Prove and
  hand off a visible change**). Upload local images with `gh pr edit` or
  `gh pr comment` using `--attach`, reference the local paths in Markdown so `gh`
  rewrites them to asset URLs, then read back the posted body and verify the URLs:

```bash
gh pr edit NUMBER --body-file .tmp/pr-body.md --attach .tmp/before.png --attach .tmp/after.png
```

## Issue queues

Skip `backlog` and `etc` issues (`notes/TODO.md`, **Backlog**) in every autonomous
workflow (`triage`, `notifications`, `weekly`, `nightly`, and `review-runs`): take no
action, post nothing, and acknowledge unread notifications. Act on them only on an
explicit `@leaf-agent` mention, and still check them during PR review (**Issues a
change finishes**).

## Environment and standing exceptions

- **Cloudflare logs.** `CLOUDFLARE_API_TOKEN` is the read-only observability token
  (`worker/README.md`, **Credentials**), set only for an agent answering an issue,
  including a CI failure report and its cause issues (`.config/tend.yaml`). Use it to
  diagnose deployed-site issues and red `publish-site` runs per `worker/README.md`, and
  always strip it with `env -u CLOUDFLARE_API_TOKEN` before running any pull request's
  code.
- **Filing issues in other repos.** Standing exception granted: file directly in
  agent-equipped targets per **Filing issues** in `/tend-ci-runner:act-in-other-repos`
  without asking permission here first.

## Task references

Read the matching reference beside this skill when your workflow reaches these tasks:

- **CI failures and red tests** (`references/ci-failures.md`): triaging a CI failure
  report or `tend-ci-cause` issue, repairing a failing test on `main` or in a pull
  request, or reviewing a test repair.
- **Nightly tasks** (`references/nightly.md`): `tend-nightly` checks — closing settled
  issues waiting on a person, applying removal criteria in the rolling survey, and
  tracking model and harness releases.
- **Review-runs: benchmark costs that grow** (`references/benchmarks.md`): weighing the
  daily `ci` `bench` artifact during `tend-review-runs`.
- **Weekly tasks** (`references/weekly.md`): `tend-weekly` maintenance — `/ui-sweep`,
  test tier budgets and the `test-macos` cap, and browser-bundle, Dependabot, and
  `pnpm` updates.
