# Testing leaf

This suite protects shipped Leaf behavior. It is TypeScript and JavaScript, run by
Playwright, Bun and Vitest; developer-tool tests belong in
`dev/` (`dev/AGENTS.md`, "Tests").

Agents wrote most of this suite, and many of its tests assert the shape the code had
rather than behavior a user depends on. Prove each contract at the lowest boundary that
preserves it, keep a browser test only where it proves boundaries working together, and
add only cases that expose distinct plausible failures, not an investigation's sampling
grid. PR CI time is for consequential failures that should block landing, however
quick the check.

## Failing tests

Before fixing a failing test, name the user-facing behavior its failure caught. A test
that broke only on the shape it read, above all one that unrelated changes keep breaking
(`git log -L`), is simplified to that behavior, moved lower, or deleted. A failure that
comes and goes on the same code is a defect, a race in the product or in the test's
setup ("Races"); fix that cause.

When a change turns a test red, the assertion is evidence, not authority. Choose the
repair that keeps both the change's intent, read from its pull request and its author's
later changes to the same surface, and the interface users and callers rely on, such as
a gesture's effect, a layout, a command or a file format: undoing part of the intent
reverses someone's decision, and moving the interface further than the change meant
makes a product decision nobody asked for. Where no repair keeps both, revert the
change or its faulty part. A wrong test gives way to a corrected check of the intended
behavior, and one that protects no user behavior is removed with that reason, never
claimed as passing.

## Run what the change needs

Run `wt setup` before testing. Run runtime tests with `pnpm run test:runtime [file]`,
server tests with `pnpm run test:server [file]`, and Playwright tests with
`pnpm run test:e2e --project=smoke|browser|journeys|smoke-firefox|browser-firefox|firefox-main|webkit-main [file]`.

A test's directory is its tier, the boundary it crosses, with a per-test budget on CI's
runner (`BUDGETS` in `dev/ts/commands/_suite/profile.ts`):

- `tests/runtime/`: one runtime module or several, in Bun without a browser; every run.
- `tests/e2e/smoke/`: the browser journeys both landing gates keep, every run
  (`--project=smoke`, and `--project=smoke-firefox` nightly).
- `tests/e2e/browser/`: a browser, its pages and gestures; under 8 s, every four hours
  on `main`.
- `tests/e2e/journeys/`: tests over budget; daily and on dispatch.
- Server tests, which sit beside the code in `server/` and `worker/server/`: under 3 s,
  every run, except those tagged `integration` (`server/AGENTS.md`, "Conventions"), which
  run every four hours on `main` and on a pull request that changes their file.
- `tests/e2e/phones/`: what people do with a phone, on a simulated iPhone and Android
  phone; nightly (`phone-suite`), and no change waits for it. A fault goes here only where
  it needs the phone's own keyboard, bars or finger.

Put a new test in the directory of the boundary it crosses. Tag a Firefox-specific or
WebKit-specific regression in `tests/e2e/browser/` `{ tag: "@firefox" }` or
`{ tag: "@webkit" }`, so `firefox-main` and `webkit-main` run it every four hours on
`main` and on a pull request that changes its file. Move a test earlier by making it
cheaper. Both landing gates add the later-tier tests in the files the change edits: each
Playwright spec (`test:e2e:edited`) and each server test file (`test:server:edited`).

Agent-facing text is a Vitest snapshot (`server/agents/__snapshots__/`), normalized for
temporary paths and ids but never for instruction text; after an intentional change,
update only the affected test (`pnpm run test:server <file> -t <name> -u`) and read the
diff. Linux evidence comes
from the candidate's and base's GitHub Actions runs on Ubuntu 24.04; local Docker only
reproduces a concrete Worker or container failure.

### Selecting checks

Run the tests that hold the behavior you changed, in any tier, including consumers of a
changed API, selector or shared primitive in files the change leaves untouched, since
the pull request's gate runs later-tier tests only from the test files it edits, and so
none for an edit to a module they share, such as one in `tests/e2e/harness/` or
`tests/in_page/`. Keep to the plausible failures the change introduces, and update the
tests whose expectation an intended change replaces, keeping the guarantees they still
protect.

On a host other sessions share, each browser test you run by hand takes time from their
work. While iterating, run the browser tests you name in Chromium alone, unless the
change is about how engines differ, and check CPU, memory pressure and other running
suites before widening a selection or its parallelism. For anything wider, such as a
whole browser file, a tier, or the other engines on the head you hand over, dispatch
`ci` on a branch you have pushed: pass `-f spec=<path>` and/or `-f project=<project>`
(for example `-f project=browser-firefox -f spec=tests/e2e/browser/foo.spec.ts`) so CI
runs only the targeted Playwright selection instead of launching all three full nightly
suites (`test`, `test-firefox`, and `test-macos`). Omit both inputs only when you need
the full multi-platform sweep. That runs on GitHub's runners, which cost nothing
for this public repository, and leaves the host free. `pnpm run check` runs the gates
pre-commit, Playwright and the server tests don't, which its `package.json` script
lists. The website's delivery checks (the site build and
`leaf-dev site verify website-worker`) run in `publish-site`, which deploys nothing they
fail, and in a dispatch of `verify-website` (`worker/README.md`, "Local development").

A change lands through a gate that runs the broad selection: a pull request's `test`
job or `wt merge`'s pre-merge. Fix a failure there that the change causes. One it
doesn't cause, such as one main's latest finished run also shows (`gh run list -w
main-suite`; confirm by running the test on main), blocks nothing and needs
no rerun: name it in the pull request as inherited, check that someone is fixing it
(`/developing-leaf`, "Land a change"), and land through the pull request, since
`wt merge` refuses on any failure.

Both gates leave most of `browser/`, `journeys/` and the server's `integration` tests to
main's own runs. The maintainer
decided this deliberately, because running every test on each change costs far too much.
They also chose not to make `test` a required check on `main`. So a pull request may
land green and break a test it never ran, and a red main is no reason to widen a change,
its tests or what the gates run.

## Put each assertion at the boundary that owns it

Put a new test in the file whose header or name states the behavior it protects,
starting one where none does.

- One runtime module's own decision is a Bun test in `tests/runtime/` (`dom.mjs`,
  `tests/served.mjs`, `effect-test.mjs` for `effectTest`, `storyTest`, `sceneTest`, and
  `playTest`); a result that depends on a primitive Bun and Chrome implement
  differently, such as `Intl.Segmenter`, is tested in the browser.
- Where the product already answers a question, use its answer (`rootOverflow`,
  `bin/leaf page events`); read the page through its public entries
  (`/runtime/leaf.js`, `/runtime/check-api.js`, the overlay's `check-api.js`) and
  a library module by its served path, never a private source path. Code that names the
  runtime inside the page goes in a typed module of `tests/in_page/`, called through
  `inPage` (`dev/in_page/AGENTS.md` says how to write one).
- What stays still for the user as something changes is a case of the matrix in
  `e2e/journeys/page-holds-still.spec.ts`: a place the user can be (`places.ts` beside
  it), a change that can arrive (`changes.ts`), or a move the maintainer chose. A
  separate test covers only what those cases don't measure.
- Test prose against what the machine states, such as a shown command against the click
  tree; wording with no machine side is left to review.
- Test focus with real clicks and keyboard arrivals, requiring `:focus` and comparing
  the paint, since current location and visible focus are separate (`dom/focus.js`,
  `shownFocus`). A keyboard test reaches its stop by `Tab` or its declared command, not
  `element.focus()`.

## Fixtures

A case takes another engine only where the engine decides what it asserts, such as a
native scroll, a focus move, layout or paint, and not where Leaf's code does. Every
Playwright test but the phones' also runs in Firefox each night (the `test-firefox`
job). So a test asserts what the user depends on in both engines, and one that takes a
reading only Chromium gives, such as a DevTools session or a trace, skips other engines
with `test.skip`.

### One page for the cases that can share it

Opening a page until it is ready takes close to half of main's browser time, so a
test's cases that can share a page run on it, each in a `test.step`.

### Processes and servers

A process a test starts ends on every exit from the test, the worker's death included,
and burns no CPU while it waits.

## Driving the browser

Drive the page as a user does, and observe it without changing it. Drag selections with
`select` (`e2e/harness/waits.ts`), since `dispatchEvent` skips the event sequence the
runtime hears. About one real press in seven moves the pointer before it lets go, and
`locator.click()` never does, so where a press redraws what is under it, move inside the
press (`press` in `e2e/browser/drafts/editor-principles.spec.ts`). `locator.click()`
scrolls its target into view, so where scroll is the subject, scroll first and read the
baseline after. A box CSS anchor positioning places
moves only at the rendering update after a scroll, so scroll it into view and wait for
`rendered` before pressing it.

### Browser errors

The `watchedBrowser` fixture fails a test on any problem a page has left at the end;
don't add a second collector or filter it. Consume an expected problem where it
happens, with `consumeBrowserErrors`, or `drainBrowserErrors` for any already recorded,
naming it by its fields or a console fragment; close a page with a recurring fault
first.

Four watches hold every test to rules in `browser/AGENTS.md`, and each header says what
its watch reports and how to fix it. Fix what they report rather than consuming it;
there is no per-test allowance list.

- `write_watch.js`: a write that changes nothing, a scroll write that moves nothing.
- `shift_watch.js`: a box moving without input, typing moving its field, a gesture's
  scroll carrying its control ("The page holds still under the user's aim"); a file or
  group not yet surveyed turns it off with `test.use({ watchShifts: false })`.
- `words_watch.js`: typed words leaving the screen without a key or press ("Typed words
  survive"); close a box as a user does.
- `swap_watch.js`: a row resizing as one occupant gives way to another ("Shared
  containers determine control dimensions"); fix the occupant.

## Page readiness

Open pages through `openPage`, and after any manual navigation call `waitUntilReady`,
which waits on the runtime's one readiness signal.

## Waits

### Results do not depend on execution speed

Every test, fixtures and watches included, gives the same result and still exercises its
situation on a machine ten times slower than the one it was written on, as CI's runner
and a host busy with other suites are. No test asserts a duration or passes or fails on
a benchmark's reading (`leaf-dev bench` reports readings for a reader to judge), and a
test makes every order it relies on between independent clocks, such as the page's
timers and rendering, the server and its own steps, by holding or stepping one or
waiting for the event that ends the other's work. Running it starved of CPU checks this
("Races"), which no landing gate does.

- Control or advance the clock behind an age, lease, grace period or timer; a fixed
  `Date.now()` stops no timer, frame, paint or observer.
- Wait for the operation's own completion signal, never elapsed time, matching samples,
  a frame count or network quiet, which look the same before an effect starts as after
  it ends: no assertion reads what a sleep left (`eslint`,
  `architecture/no-sleep-assertions`). Count frames (`oneFrame`) only where one rendering update
  is the claim, check `getAnimations()` where the subject may be moving, and poll
  readiness stated in the page with `inPage`'s `waitFor`, since `page.evaluate` takes no
  timeout.
- A wait takes the suite's deadline, `SERVED_TIMEOUT_MS` or `HANDOVER_DEADLINE_MS`,
  never a literal (`eslint`, `architecture/no-literal-timeouts`).
- Test a race by holding and releasing the request, callback, frame or lock explicitly,
  with completion delayed tenfold, and keep a control that still fails.

### Transient states

Use `expect(...)` for a state that becomes stable. Read a transient one once, after the
step that causes it has finished, since an auto-retrying assertion passes on the first
matching frame whatever the gesture does next. The choice is which step must have
finished, and each helper's comment says what it waits for: the gesture's own answer
(`sending` around the gesture; `undo` for ⌘Z); a change written behind a live page
(`told`); the repaints input queued (`rendered`, also between repeated presses) or a new
window size brings (`resized`); or a motion's end (`panelSettled`, `scrollSettled` once
the scroll has started).

## Races

Order a race that appears only under load with `holdRoutes` (or `page.route` inside
one), registered before the gesture or navigation it catches, rather than repeating the
test, and assert the order the route created.

`leaf-dev suite flake` reproduces a failure under load and then confirms the route
holds; run the merge base the same way to learn whether the change caused it.

### Test-made noise

Instrumentation adds no noise to a channel a test asserts is quiet, as `refuse` aborts
with the `aborted` reason.

## Make a green test non-vacuous

Name the one product change that would make each assertion fail, and set up the fixture
so that change reaches what is measured: an assertion that nothing moved spans a
transition that would move without the rule. When a size transition can run in both
directions, test both growing and shrinking, since the two directions expose different
faults (such as unclipped overflow while growing, or a size cap clamping the first frame
while shrinking). `tests/e2e/journeys/render-check-fixtures.spec.ts` runs every authored
page through the render
check and its journeys, so a new widget or page needs no case of its own, and a new
surface or typed box joins a journey by its keys or route. A sweep over controls pins
the ids or count it walks, before and after any reload, and asserts that the set is
non-empty and every expected kind was reached.

### Absences

An absence asserted before the runtime's deferred step passes on the frame before the
decision, and a fixed wait reaches that step later on a slower machine. Read it once,
after an event ordered behind the moment the forbidden behavior would have happened,
such as `roundTrip`, `told` or a later gesture of the same kind, and keep a
control that first produces it.

### Removing a test another covers

One surviving test has to reach the same fixture state by the same route and make the
same assertion; survivors that each hold one part leave the combination unheld, as two
routes into one command can differ around it. Read the survivor itself, since its name
or comment can claim a state its fixture never reaches.
