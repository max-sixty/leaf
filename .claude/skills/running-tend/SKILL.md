---
name: running-tend
description: Project-specific instructions loaded by tend workflows alongside AGENTS.md.
---

# Running tend — leaf

Run tests in the environment the workflow already prepared. Skip `wt setup`: its system
package installation needs privileges the Tend sandbox lacks.

## Landing

Tend runs in `merge: yolo`, so most pull requests land on Tend's own review and CI.

- **Outsiders' code and issues.** Code written by anyone but `max-sixty` or this bot
  waits for `max-sixty` to merge it, whoever opened the pull request. That includes an
  update from Dependabot, and a pull request you opened from a patch in an issue or a
  comment, as written or adapted. So does any change of yours that began in what such a
  person wrote in an issue or a comment, whether it mends a fault or adds something, and
  even where an issue of yours stands between, since their words can steer what you
  write. When you open one, say in its description whose code or issue it is. Review it
  as you would any other and approve it when it earns approval, but merge it only once
  `max-sixty` has approved its current head or asked for the merge in the thread. A
  request from anyone else, its author included, doesn't count.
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

Judge what a change earns by root `AGENTS.md`'s **Weigh what a change adds**, **Fix
the underlying issue**, **Stage** and **The maintainer decides**.

- **Weighing first.** Weigh the change, with the recent history of the files it
  touches, before searching it for defects, and weigh it again when a defect shows a
  cost you missed. When the weighing rejects an addition, report that: a bug reported
  in it gets patched and the addition lands.
- **Unapproved cost.** Leave core complexity whose code cost the maintainer hasn't
  approved to them with a `COMMENT`. A look or design they picked before seeing that
  cost doesn't approve it.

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
  capture base and head with `dev/leaf-dev stills --state NAME` (see `--help` for
  scheme and viewport, adding `--viewport phone` when the change could differ on a phone
  per `browser/AGENTS.md`, and `dev/ts/lib/states/index.ts`'s header for when to add a state),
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

## Asking the maintainer

Before you assign `max-sixty` or leave work waiting on their decision, name what requires
it: the entry in root `AGENTS.md`'s **The maintainer decides** list that covers the
change, the purpose the code can't tell you, or the approval **Landing** requires. When
you can name none of these, decide it yourself and carry on with the work.

An entry covers a fix only when the fix itself does what the entry describes. Touching a
design the maintainer picked isn't enough, and neither is another candidate that would
change the look. So before asking, or patching a dependency, look for a fix that gives up
nothing, starting from what the code, its dependencies and the platform already do for
the case. If you find none, say in the request what you tried. Where only **Landing**'s
approval is missing, open the pull request, which is the request.

## Issue queues

Skip `backlog` and `etc` issues (`../developing-leaf/references/issues.md`) in every
autonomous workflow (`triage`, `notifications`, `weekly`, `nightly`, and
`review-runs`): take no action, post nothing, and acknowledge unread notifications. Act on them only on an
explicit `@leaf-agent` mention, and still check them during PR review (**Issues a
change finishes**) and in the weekly backlog review (`references/weekly.md`).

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
  issues waiting on a person, applying removal criteria in the rolling survey, pruning
  notes that went stale, and tracking model and harness releases.
- **Review-runs: benchmark costs that grow** (`references/benchmarks.md`): weighing the
  daily `ci` `bench` artifact during `tend-review-runs`.
- **Weekly tasks** (`references/weekly.md`): `tend-weekly` maintenance — `/ui-sweep`,
  the backlog review, test tier budgets and the `test-macos` cap, and browser-bundle,
  Dependabot, and `pnpm` updates.
