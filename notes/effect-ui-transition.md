# Effect UI transition

The plan for moving Leaf's browser runtime onto Effect UI. It holds the goal, what is
left, the maintainer's decisions and how the work runs. What is finished lives in the
code and the commit log: a change that lands takes its item out of this file.
`browser/AGENTS.md`, "Renderers", says how the code is written.

## Goal

Leaf's browser code reads as if it had been designed around Effect UI from the start:

- One Effect UI tree draws the page and everything Leaf adds to it. A plain
  `Layer.effect` service drives what isn't HTML, such as scroll, focus and storage.
- Every fact has one owner and one writer, inside Effect or Effect UI.
- Each change takes out an old owner, so the runtime ends with less logic than it
  started with. Lines of code are a rough measure of that, not the aim.

`uv run leaf-dev effect-census` counts the old forms still in the code, and its `--check`
refuses a change that adds to them.

## Where it stands

One root draws the page and all of Leaf's chrome. The document pass, the stage scheduler
and the separate chrome roots are gone. The floating panel, the comment box, thread
opening and navigation, the margin's cards and layout, and Versions have each been
rebuilt whole.

## What's left

In order.

1. **Shared service tags and `application.ts`'s seam-breakers.** Add zero-implementation
   `Context.Service` tags below `records/` in `runtimeLayers` (`.config/eslint.config.mjs`)
   so services in `records/` compose through `Layer.provide` instead of `Layer.unwrap`
   callback wiring. Replace `supplyMargin` and `marginNow` with a `MarginOverlay`
   `Context.Reference`, break the construction cycles in `application.ts` that nothing
   needs, and move `ThreadCardOpen.presented` and `features/thread-routes.ts` onto native
   Effects.
2. **The panel's walks and dialogs**: `navigation.ts`, `question-walk.ts`,
   `go-to-sequence.ts`, `change-walk.ts`, `page-map-dialog.ts`, and the state other panel
   modules keep outside Effect (`walkedCard`, `pendingSeats`, `iconUrls`,
   `loadingReading`). With them goes the frame that a press in the page map waits before
   it lands.
3. **Focus, presses and keys** (`dom/focus.ts`, `dom/press.ts`, `dom/keyboard/`), whose
   listeners start at import rather than with the root.
4. **Module state, service lookups, and `atom-read` sites.** Replace module-level `let`
   state (including the comment box's deferred gesture and resource variables, `unfollow`
   and `waiting`), unscoped registrations, `getService()` lookups, and imperative
   `atom-read` sites. A read that something drawn or kept depends on becomes a derived
   Atom, a view's read or a Subscription, and the copy it kept in step goes. A read taken
   once, as the user acts, becomes `registry.get` in the service that does the act.
   Renaming a read without taking out what it kept in step doesn't count. The census
   misses two reads of the floating box's `data-lf-placement` attribute in
   `floating-response.ts`, the size observer's guard and the `ready` that `box-acts.ts`
   calls. Both should read `placed`.
5. **Remaining `application.ts` factories and `StandBox`.** Move any remaining
   synchronous controllers into `Layer.effect` only when their internals are rebuilt, and
   have a widget seat's reading refuse a comment box before the box moves there
   (`StandBox`).
6. **A last look.** For each boundary still standing, name what a user or a package relies
   on it for, and take out any that nobody does. An outside review checks the answer.

## Decisions

The maintainer made these; don't reopen them.

- Package authors get no backward compatibility. A change moves every package, example and
  test in the tree with it. Growing the package interface still needs the maintainer.
- Each area is rebuilt whole, in one change, rather than ported piece by piece.
- State outside Effect is held to strictly: a landing's PR names any it leaves, and why.
- Zero-implementation Effect `Context.Service` tags may live below `records/` in
  `runtimeLayers`; upward implementation imports stay forbidden.
- Host services are plain-method objects built in `Layer.effect` (yielding
  `AtomRegistry.AtomRegistry` and sibling services once, matching `EditorSessions`,
  `Notifications` and `Errors`), rather than Effect-returning methods per synchronous
  helper.
- The root mounts on `<body>`. `<lf-age>` alone keeps a root of its own.
- A package's thread reader draws in the page's tree, never in its own shadow root.
- A reload brings everything back exactly, a discarded tab's included (`prepaint.ts`).
- What runs before the app loads (`prepaint.ts`, `bootstrap.ts`) stays outside it, so a
  page whose script fails can still be read and keeps the user's words.
- Send keeps today's motion (`comment-placement.ts`).

Decisions about one module are in that module's header.

**Not part of this work:** widgets' own Mounts, unless a user meets a fault; the transport
(`host/state-feed.ts`, `host/delivery.ts`); the algorithms that read the authored page;
CodeMirror's editing; the frame pass and the test harness.

**Waiting on an Effect release after 4.2.1:** Back and Forward stay in
`records/history.ts` until it ships `Effect-TS/effect#11909`. It also brings `#11584`,
`#11760` and `#11931`; `#11759` is still open.

**Left open by the maintainer:** whether the published site also ships HTML that shows
before any script runs.

## How the work runs

- One session keeps the overview, and each change gets a fresh builder. Changes are built
  side by side unless one needs a contract another is still writing. No two builders own
  one transition.
- Judge a change by the owner, writer or round trip it takes out. Hold a merge only for
  what people meet in ordinary use.
- Answer for growth with `leaf-dev bench`, base beside head. Don't compare designs by
  timings.
- Stop and ask the maintainer when a change would reopen a decision, patch or work around
  Effect, edit the census, leave two owners for one job, weaken a test, reach outside its
  scope, or need a second try at the same fault. `effect-census --check` refuses growth
  in any class, even when another class falls. When retiring a `chrome-root`, `stage`,
  `bus`, `hand-runtime` or `draw-wait` adds sites in another class, show the maintainer
  both counts rather than rewriting the new sites into a form the census doesn't count.
- After each $1,500 or so of spend, a fresh reviewer in another harness judges the whole
  effort from the goal, the code and the merged changes, without the overview's own
  verdict. It asks whether Leaf is closer to plain Effect UI, whether anything rebuilds
  what Effect UI already has, and which constraints it would drop. If it finds drift, no
  new work starts until the maintainer decides.
