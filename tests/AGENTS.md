# Testing leaf

This suite protects shipped Leaf behavior; developer-tool tests belong in `dev/tests/`
(`dev/AGENTS.md`, "Tests"). What a test proves, not what it imports, decides where it
lives, so a check that holds a product schema's consumers to it, eval fixtures
included, lives here.

Agents wrote most of this suite, and many of its tests assert the shape the code had
rather than behavior a user depends on. Prove each contract at the lowest boundary that
preserves it, keep a browser test only where it proves boundaries working together, and
add only cases that expose distinct plausible failures, not an investigation's sampling
grid. PR CI time is for consequential failures that should block landing, however
quick the check.

The suite's cost is CPU time, which every run pays (`leaf-dev suite profile`), so
remove a fixed delay rather than lean on parallel workers. A browser test that is slow,
or fails on timing or geometry outside its contract, gets its setup repaired or its
contract moved lower.

Each helper's docstring and each watch's header owns how it works; code cites the
sections below by heading.

## Failing tests

Before fixing a failing test, name the user-facing behavior its failure caught. A test
that broke only on the shape it read, above all one that unrelated changes keep
breaking (`git log -L`), is simplified to that behavior, moved lower, or deleted. Look
at the pictures a failing browser test lists in its report ("Captured pictures": each
page it held, and each element an axe sweep flagged, outlined as the sweep found it; CI
uploads them) before reading the cause off the assertion. A failure that comes and goes
on the same code is a defect, a race in the product or in the test's setup ("Races");
fix that cause.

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

Run `wt setup` before testing. Run one test by node id or `-k` with `-n0`, and the Node
tests with `pnpm run test:runtime [file]`.

A test's directory is its tier, the boundary it crosses (`TIERS` in `conftest.py`), with
a per-test budget on CI's runner (`BUDGETS` in `leaf_dev/commands/suite/profile.py`):

- `model/` and `process/`: one tier, under 3 s, every run, split by subject. `process/`
  tests what a server or subprocess itself does; `model/` holds the rest, and its tests
  may still start a subprocess or a server.
- `smoke/`: the browser journeys both landing gates keep, every run.
- `browser/`: a browser, its pages and gestures; under 8 s, each push to main.
- `journeys/`: tests over budget, or needing the external network and marked
  `network`; each push to main.

Put a new test in the directory of the boundary it crosses, choosing between `model/`
and `process/` by its subject, and move one earlier by making it cheaper. A subject
spanning boundaries has a module of the same name in each directory (`model/` and
`process/` share one), with its helpers in the largest; a subject too large for one
module is a package, such as `browser/margin/`.

Broad discovery runs `model/`, `process/` and `smoke/`, and `--run-main` every
directory; both landing gates add the `browser/` and `journeys/` tests whose own source
the change edits (`--changed-since`, whose misses `pytest_collection_modifyitems` lists,
with how to run offline).

CLI output and agent-facing text are regtest recordings, normalized for temporary paths
and ids but never for instruction text; after an intentional change, reset only the
affected test (`--regtest-reset -n0 <node-id>`) and read the diff. Linux evidence comes
from the candidate's and base's GitHub Actions runs on Ubuntu 24.04; local Docker only
reproduces a concrete Worker or container failure.

### Selecting checks

Run the tests that hold the behavior you changed, in any tier, including consumers of a
changed API, selector or shared primitive in files the change leaves untouched, since
the pull request's gate selects later-tier tests only by their own edits. Exercise
transitions as well as resting states: a shared row can fit each occupant and still
resize when one replaces another. Keep to the plausible failures the change introduces,
and update the tests whose expectation an intended change replaces, keeping the
guarantees they still protect.

On a host other sessions share, each browser test you run by hand takes time from their
work. While iterating, run the browser tests you name in Chromium alone, unless the
change is about how engines differ, and check CPU, memory pressure and other running
suites before widening a selection or its parallelism. For anything wider, such as a
whole browser file, a tier, or the other engines on the head you hand over, dispatch
`ci` on a branch you have pushed (`gh workflow run ci --ref <branch>`). That runs every
test in Chromium, and the browser tests again in Firefox, on two of the runners all pull
requests share, for up to six hours. So dispatch it once the branch has stopped
changing; a second dispatch on the branch ends the first. On macOS, only the daily run
takes the whole suite, and a dispatch can run the tests you name ("Races"). `pnpm run
check` runs the gates pre-commit and pytest don't: the `worker/src/` and `browser/types/` type checks and the bundle lock check. The website's
delivery checks (the site build, the Worker's dry-run deploy, `leaf-dev site verify
website-worker`) run on a pull request and in `publish-site`, not in `wt merge`.

A change lands through a gate that runs the broad selection: a pull request's `test`
job or `wt merge`'s pre-merge. Fix a failure there that the change causes. One it
doesn't cause, such as one main's latest finished run also shows (a newer push cancels
main's waiting run; confirm by running the test on main by node id), blocks nothing and
needs no rerun: name it in the pull request as inherited, check that someone is fixing
it (`/developing-leaf`, "Land a change"), and land through the pull request, since
`wt merge` refuses on any failure.

Both gates leave most of `browser/` and `journeys/` to main's own runs. The maintainer
decided this deliberately, because running every test on each change costs far too much.
They also chose not to make `test` a required check on `main`. So a pull request may
land green and break a test it never ran, and a red main is no reason to widen a change,
its tests or what the gates run.

## Put each assertion at the boundary that owns it

Put a new test in the module whose docstring names the behavior it protects, starting
one where none does. File-side fixtures live in `interact_support.py`, browser fixtures
in `render_harness.py`, reusable browser cases in `render_cases_*.py`, full-page
regressions in `fixtures/pages/` (`examples/AGENTS.md`), ordinary web pages in
`fixtures/plain/`, and the widgets a test serves in `fixtures/widgets/` (a fixture
package's in its own `widgets/`), written in TypeScript so the type check holds them to
the widget API.

- One runtime module's own decision is a Node test in `tests/runtime/` (`dom.mjs`,
  `tests/served.mjs`); a result that depends on a primitive Node and Chrome implement
  differently, such as `Intl.Segmenter`, is tested in the browser.
- A property one page causes belongs in `render_revision`, so `leaf page check --render`
  reports it to that page's author; one identical for every valid page, such as
  `arrival_findings`, belongs in the suite, which calls a probe through
  `render_probes.evaluate_probe` for a state no authored page reaches.
- Where the product already answers a question, use its answer (`root_overflow`,
  `stored_draft`, `event_log.read_events`); read the page through its public entries
  (`/runtime/widget-api.js`, `/runtime/check-api.js`, the overlay's `check-api.js`) and
  a library module by its served path, never a private source path. Code that runs in
  the page and calls the runtime, or reads data it serves or posts, goes in a
  `tests/in_page/` module, so the type check holds it to what it reads
  (`leaf_dev/in_page/__init__.py`); a DOM read may stay beside its assertion.
- What stays still for the user as something changes is a case of the matrix in
  `journeys/test_page_holds_still.py`: a place the user can be, a change that can
  arrive, or a move the maintainer chose. A separate test covers only what those cases
  don't measure.
- A corpus source gets its own case only when its content is the cause under test; put
  a probe's independent faults on one composed page beside clean controls, and test a
  reading made from declarations on a widget that declares them (`serve`'s
  `layer_registry`, `layer_widgets`).
- Test prose against what the machine states, such as a shown command against the click
  tree; wording with no machine side is left to review.
- Test focus with real clicks and keyboard arrivals, requiring `:focus` and comparing
  the paint, since current location and visible focus are separate (`dom/focus.js`,
  `shownFocus`). A keyboard test reaches its stop by `Tab` or its declared
  command, not `element.focus()`, and `focus.release_focus`, not `blur()`, resets
  where Tab starts. Read a ring through `rings_drawn` and `ring_faults`, since an
  ancestor may draw it.

## Fixtures

Every test runs under `isolated_session`; don't move `HOME`. A test changes its process
(an environment variable, the working directory, a module's attribute) only through
`monkeypatch` or a fixture built on it (`sessionless`), and gives a subprocess another
environment as its `env` (`codex_env`); `pytest_runtest_teardown` fails one that leaves
the process changed. A subprocess runs leaf as `LEAF_COMMAND`.

Choose the page fixture by boundary: `serve` for a complete page over real HTTP,
`page_dir` for command-level files, `ModelPage` with `model_folds.py` for markup and a
log handed straight to admission. Build markup with `leaf_page`, name a page or product
document with `named_source`, sweep pages with `authored_sources()` or
`published_sources()`, and copy a prepared page with `initialized_page` unless
initialization is the subject.

Browser tests use the `browser` and `serve` fixtures, which share one driver and Chromium
per worker, as `firefox_browser` and `webkit_browser` share their engine's process. A
case takes another engine only where the engine decides what it asserts, such as a
native scroll, a focus move, layout or paint, and not where Leaf's code does. Every
test that takes `browser` among its fixtures or as an engine parameter also runs in
Firefox each night, where `--browser firefox` lends Firefox as `browser` (the
`test-firefox` job); one that asks for it by name at run time stays in Chromium. So a
test asserts what the user depends on in both engines, and takes a reading only
Chromium gives, such as `devtools` or a trace, through `chromium_alone`, which skips
the test in Firefox at that reading. Start
another browser or subprocess only when its configuration, process boundary or lifetime
is under test, and add workers only for a measured benefit.
Panel state lives in `localStorage` and reading position in `sessionStorage`, which a
reload keeps, so a test of a first visit clears both; two tabs of one user share
`one_user`, and drafts live on the page's server (`stored_drafts`,
`write_draft_elsewhere`).

### One page for the cases that can share it

Opening a page until it is ready takes close to half of a push run's browser time, so a
test's cases that can share a page run on it as subtests, which `suite_profile` budgets
per case. A case takes a page of its own, as a `parametrize` axis, where it changes the
engine or something the whole document declares, writes the log or a revision, changes
something the page holds once (the anchored comment box, the panel, a draft), or consumes a watch
finding, which a watch reports once per page. Shared-page cases each take their own part
of the page or undo what they changed, in an order where none moves content the shift
watch reads.

### Processes and servers

A process a test starts ends on every exit from the test, the worker's death included,
and burns no CPU while it waits. Take each resource from its owner
(`test_the_resources_a_fixture_owns_are_taken_from_that_fixture` names each). A process that could
outlive a dead worker watches it, as a page server watches its session claim, a
temporary server the process that ran it, and `session_process` a pipe the worker holds.
Stop a persistent server explicitly, and end a process by closing its pipe or with
SIGTERM, never SIGKILL (`test_no_test_ends_a_process_with_sigkill`).

## Driving the browser

Drive the page as a user does, and observe it without changing it. Drag selections with
`select`, since `dispatchEvent` skips the event sequence the runtime hears.
`locator.click()` scrolls its target into view, so where scroll is the subject, scroll
first and read the baseline after. A box CSS anchor positioning places moves only at the
rendering update after a scroll, so scroll it into view and wait for `rendered` before
pressing it (`press_scale`, `browser/test_render_playwright_trace.py`). Read traffic
from the runtime's ledger, set network conditions with `page.route`, and use an init
script only to record a sequence or an instant. A gate test of a deliberately faulty
page passes `browser.unwatched`, since `render_revision` reports that page's errors
itself.

### Browser errors

The `browser` fixture fails a test on any problem a page it made has left at the end;
don't add a second collector or filter it. Consume an expected problem where it
happens, with `consume_browser_errors`, or `reported_browser_errors` when it arrives in
parts, naming it by its fields (`leaf/base/findings.py`) or a console fragment
(`is_problem`); close a page with a recurring fault first.

Four watches hold every test to rules in `browser/AGENTS.md`, and each header says what
its watch reports and how to fix it. Fix what they report rather than consuming it;
there is no allowance list.

- `write_watch.js`: a write that changes nothing, a scroll write that moves nothing.
- `shift_watch.js`: a box moving without input, typing moving its field, a gesture's
  scroll carrying its control ("The page holds still under the user's aim"); in a
  module marked `shifts_unsurveyed`, only a test marked `watch_shifts` runs it.
- `words_watch.js`: typed words leaving the screen without a key or press ("Typed words
  survive"); close a box as a user does.
- `swap_watch.js`: a row resizing as one occupant gives way to another ("Shared
  containers determine control dimensions"); fix the occupant.

Code that commits a visible effect after a native `await` loses its input, so its move
reads as one without input; `input_work_watch.js` says how a fixture keeps it.

`test_widget_quality.py` holds Leaf's own widgets to a clean `package check --render`
report.

## Page readiness

Open pages through `open_page`, and after any manual navigation call `wait_until_ready`,
which waits on the runtime's one readiness signal. Network quiet implies none of its
stages, and a key pressed before replay can be lost silently, so never combine the
stamps or wait for a deferred widget by name. To measure a page before its runtime
starts, call `displayed` first.

## Waits

### Results do not depend on execution speed

Every test, fixtures and watches included, gives the same result and still exercises its
situation on a machine ten times slower than the one it was written on, as CI's runner
and a host busy with other suites are. No test asserts a duration or passes or fails on
a benchmark's reading (`leaf-dev bench` reports readings for a reader to judge), and a
test makes every order it relies on between independent clocks, such as the page's
timers and rendering, the server and its own steps, by holding or stepping one or
waiting for the event that ends the other's work. Running it starved of CPU checks this
("Races"), as CI's daily macOS job does for the suite and no landing gate does.

- Control or advance the clock behind an age, lease, grace period or timer; a fixed
  `Date.now()` stops no timer, frame, paint or observer.
- Wait for the operation's own completion signal, never elapsed time, matching samples,
  a frame count or network quiet, which look the same before an effect starts as after
  it ends: no assertion reads what a sleep left (`test_no_assertion_rests_on_a_sleep`),
  and `lock_contention`, not a sleep, shows a lock taken. Count frames (`one_frame`)
  only where one rendering update is the claim, check `getAnimations()` where the
  subject may be moving, and poll readiness stated in the page with `wait_for_probe`,
  since `page.evaluate` takes no timeout.
- Bound what could hang with the suite's deadlines
  (`test_a_wait_takes_the_suites_deadline`), at least ten times its longest time on
  CI's runner, and report on expiry which completion is missing; a time limit never
  turns unfinished work into a pass. A deadline the product applies inside code a test
  calls, such as the prompt hook's bound on a server start, gets `STATED_TIMEOUT`,
  shortened only to 0 or where the work can never finish.
- Test a race by holding and releasing the request, callback, frame or lock explicitly,
  with completion delayed tenfold, and keep a control that still fails.

### Transient states

Use `expect(...)` for a state that becomes stable. Read a transient one once, after the
step that causes it has finished, since an auto-retrying assertion passes on the first
matching frame whatever the gesture does next, and wait for what the gesture itself
changes rather than a stand-in that comes first, such as an optimistic `pending:` card
(`wait_for_pending_mark`). The choice is which step must have finished, and each
helper's docstring says what it waits for: the gesture's own answer (`sending` around
the gesture with `round_trip`, or `delivered` where the test holds the answer's
application; `undo` for ⌘Z); a change written behind a live page (`told`); the page's
next read or tick (`nudge`, `ticked`); the repaints input queued (`rendered`, also
between repeated presses); or a motion's end (`panel_settled`, `resized`,
`scroll_settled` once the scroll has started). Where applying the server's response is
the subject, wait for `data-lf-applied`, which counts only actions, reports and undos;
observe a comment, reply or reaction by its paint.

## Races

Order a race that appears only under load with `hold_routes` (or `page.route` inside
one), registered before the gesture it catches (`primed` or `held_events` for the first
navigation), rather than repeating the test, and assert the order the route created. Name
an event by what its append returned, since the log's last event may be a `read` an open
page appended. A route that lets the server answer (`route.fetch()`) and withholds the
response attaches its listeners before the fetch, since freshness reads still name the
append. Where Playwright loses the Page for a tab Chromium opened, use `opened_tab`.

`leaf-dev suite flake` reproduces a failure under load and then confirms the route
holds; run the merge base the same way to learn whether the change caused it. A watch
finding CI reports and this machine doesn't is usually a frame landing later on the
slower runner, outside the input window that credits it, which a slower CPU shows and
load alone rarely does: flake's background band, `--load` and `--cpu-throttle` each
give one (its module header says how), and one can miss what another reproduces.

A failure only the nightly macOS job (`test-macos`) shows reproduces on its runner from
any machine, through a `ci` dispatch that `leaf-dev suite flake`'s module header
describes.

### Test-made noise

Instrumentation adds no noise to a channel a test asserts is quiet, as `refuse` aborts
with the `aborted` reason. Consume a deliberate HTTP error by its diagnostic
(`http_error_console`) or assert its status, and wrap a deliberate server restart in
`restarting`, asserting any diagnostic inside the block.

## Frames, sequences, and instants

A test crosses the transition that could reveal the fault; two reads of one final state
say nothing of the motion between them. Hold a frame (`HOLD_MOTION`), record a sequence
in the page only when the intermediate order is the contract, and capture an instant
within one rendering turn with a page-side observer, the stamp marking completion.
Measure a node the runtime rebuilds in the page-side call that finds it, since a
detached node measures as zeros, and cover a press and arriving news, with a pixel diff
for borders, outlines and shadows. When a size transition can run in both directions,
test both growing and shrinking, since the two directions expose different faults (such
as unclipped overflow while growing, or a size cap clamping the first frame while
shrinking).

## Make a green test non-vacuous

Name the one product change that would make each assertion fail, and set up the fixture
so that change reaches what is measured: an assertion that nothing moved spans a
transition that would move without the rule. Check what a lower layer already
guarantees, as a send queue that drops a second POST hides whether the widget refused
it. `test_page_fixture_renders` runs every corpus page through the render check and its
journeys, so a new widget or page needs no case of its own, and a new surface or typed
box joins a journey by its keys or route. A sweep over controls pins the ids or count it
walks, before and after any reload, and asserts that the set is non-empty and every
expected kind was reached.

### Absences

An absence asserted before the runtime's deferred step passes on the frame before the
decision, and a fixed wait reaches that step later on a slower machine. Read it once,
after an event ordered behind the moment the forbidden behavior would have happened,
such as `round_trip`, `told`, `ticked` or a later gesture of the same kind, and keep a
control that first produces it.

### Removing a test another covers

One surviving test has to reach the same fixture state by the same route and make the
same assertion; survivors that each hold one part leave the combination unheld, as two
routes into one command can differ around it. Read the survivor itself, since its name
or docstring can claim a state its fixture never reaches.

## Failure messages

A test that needs a subprocess's streams asserts its return code and puts stdout and
stderr in the message. Assert output by meaning, such as `spoken` for the
registry-backed reading, and a refusal by its words, since a nonzero exit also passes on
a crash.
