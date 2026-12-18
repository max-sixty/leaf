# The browser runtime

This file holds the rules for `../leaf.js` and `browser/runtime/`: who owns what, the
library of shared web code, startup, and the runtime's checks. Browser-wide interface,
style, widget and renderer rules are in `../AGENTS.md`, the keyboard's in
`dom/keyboard/AGENTS.md`, and the owner tables in `owners.md`.

## Runtime ownership

Each module owns one concern and states it in its header. Owners import stable
capabilities directly, and receive from `application.js` the collaborators whose
construction order or lifetime it owns. Checks: `../../.config/dependency-cruiser.mjs`
for the routes through the import graph, eslint for the import layers (`runtimeLayers`
in `../../eslint.config.mjs`) and literal import paths, and knip
(`../../.config/knip.js`) for import cycles.

The runtime runs only in a document Leaf composed, served or exported with the runtime,
after its prepaint, so no module carries a fallback for a document Leaf didn't compose.
A copy of a page that has to open without Leaf's runtime is exported without it
(`leaf page export`).

Every rendering callback runs in the one pass per frame that `lib/frame-pass.js` holds,
which the settled reading counts (`base/rendering.js`). A callback does its layout reads
before its writes. A forced style or layout read costs where it lays out again, lays out
hidden content (`../browser-support.md`, "A style read lays out a size
container's contents") or delays the frame that shows the input's result. What a scroll changes that CSS can't follow is read again when the scroll
ends (`watchScrollEnds`), unless the reader would see it wrong until then; a reading
taken at each scroll writes only where its answer changes.

On the largest page `leaf-dev bench` generates, a keystroke and a wheel step each fit in
12 ms of main-thread time once the move onto idiomatic Effect is done (root `AGENTS.md`,
"Responsiveness"). Avoid a step that walks one of the page's collections once for each
member of another, and a style or layout pass forced once per element: each grows with
the square of the page.

Each DOM value has one writer, since two owners that set it in turn rewrite it whenever
either paints. A page's state depends on its present conditions, not on the path that
led there: resized back, it shows what it showed at that width; a surface opened and
closed leaves no nodes or listeners behind; a page nobody touches writes nothing and
requests no frames, apart from the one a framed page waits for before each look for news
(`host/state-feed.ts`). So whatever sets a state clears it when the width or gesture
behind it ends, and an absent value is a missing attribute. The margin departs from this
by design, since a new row fits around the rows already there
(`annotations/annotation-overlay/margin-layout.js`).
Checks: `tests/write_watch.js` fails a write that changes nothing, and
`test_page_fixture_renders` checks every corpus page, its `scroll_findings` failing a
value a scroll rewrites on every step.

### The library of shared web code

`lib/` holds the web code that packages share with one another or with the runtime:
code that keeps none of the page's state and calls nothing of Leaf's. A function that
reads the page's state, the registry or anything else Leaf composes is not library
code; it stays in its owner behind `widget-api.js`, which gains a name only as
`../../packages/AGENTS.md`, "A widget's need of Leaf", says.

- A library module imports only `/vendor/` bundles and the modules beside it; a
  stateless runtime helper it needs moves into the library. The runtime imports a
  library module by relative path and never re-exports one (lint,
  `../../eslint.config.mjs`).
- A prepared installation compiles the library into one chunk that every page's boot
  loads (the `lib` group in `../../build/runtime-bundle.mjs`), so a `/vendor/` bundle a
  library module imports statically loads with every page, as the Markdown parser does
  (`lib/markdown.js`), and one only some pages need is imported lazily.
- A library module's header and doc comments are its whole documentation; the package
  references describe none of its functions.

### One writer for each fact

Each mutable fact has one authority and one writer in the browser. `applicationState`
(`state/semantic-state.js`) combines the authored initial values, the server's latest
reading and this tab's unresolved gestures into one immutable state, holding no renderer
nodes, promises or DOM attributes, which components read through selectors and never
write (root `AGENTS.md`, "The document starts state; the log changes it"). Add no second
cache, pending map, replay list or DOM attribute as another source for a fact; a
rendering may expose state for CSS and render checks, but no code reads it back. Before
writing state, find the fact's authority in `owners.md`.

Widgets draw the complete state, unset and undecided values included, and undo never
rebuilds a widget or replays authored actions into the DOM. A page widget draws on the
actions logged up to the version shown, as `restated` leaves them; a widget in a thread
message draws on its whole thread. An unresolved gesture adds only what it decides by
itself: a thread opened, the user's reply and its wait, a widget's own `awaits`, a
refused send's words. It never changes where a workflow stands, even as time passes,
apart from that `awaits` until the server's reading arrives, and on a refusal the
browser returns to the server's state.

A value only one component reads and writes lives in that component's `model`, drawn
under a key that changes when the value should reset, as the menu's head keeps the line
counts it first measured (`MenuStatus`, `panel/menu-view.ts`). A value several components
or owners read is a selection of `applicationState` (`selectPart`) or an Effect Atom, and
a value derived from those is an atom that reads them through `get` (`Atom.make((get) =>
…)`, with `Atom.family` for one atom per key). Read such a value inside the component,
atom, or `Layer.effect` host service that uses it; `readAtom`, a one-time read outside
them, stays only in owners that `../../notes/effect-ui-transition.md` retires. Code that
changes such a value publishes the state or sets the atom and calls no renderer; work
that reacts to the change runs in a component or a `Layer.effect` host service as
`../AGENTS.md`, "Renderers", says.

Focus, scroll position, selection, open disclosures, a drag and layout stay out of the
log and out of atoms and live on their DOM node; a reading that follows one reads its
invalidation through `get` (`base/state-atom.ts`, "Invalidations"). Code that replaces a
node carries them to its replacement by the key the replacement uses. A revision draws
its source in the page's tree, which keeps each node whose key the revision keeps
(`records/leaf-root.js`), and `records/carry.js` carries what an element with an authored
id holds where the revision replaces the element. `records/typed-words.js` keeps the
words typed in any field a draw replaces. Delay the revision only for a gesture
in progress that has no value to carry, such as an open anchored comment box (`features/version.js`).

State kept for one press, open view or connection lives in one record that starts and
ends with it (`pressRecords` in `dom/press.js` for a press), one record per phase where
it has phases. Each resource a phase opens is a field of the record whose end releases
it, rather than a variable reset by hand at every place the press, view or connection
can end.

### One answer for each question

A question the runtime asks in many places has one owner, which every caller asks, since
a second copy drifts from it at the edges, such as under a stuck header or in a shadow
tree. Before writing or approving a predicate or measurement, look for its question in
`../AGENTS.md`, "The browser answers first", then find its owner in `owners.md`. A
change that creates an owner adds its row.

### Facts both runtimes know

A fact Python and the browser both use has one home. One runtime owns it and sends it to
the other as data, as the server sends its state in `/api/state`, whose type the build
generates from `../../src/leaf/serving/served_state/state.schema.json`; or the kernel registry declares it and
both read the serving Leaf's copy (`state/kernel-facts.js`). Only a fact the registry
can't settle alone is generated (`build/vendor.mjs`). Runtime code spells such a value
through a generated type, so a misspelling fails the type check; where only a literal
can carry it, as in a stylesheet, `build/registry.test.mjs` holds the spelling to the
declaration. An algorithm both runtimes run shares a case file (`tests/*_cases.json`).
A parity fixture, or a test that scans one language's source for the other's names, is
the last resort; in review, ask why the fact isn't generated.

## Startup and presentation

Delivery wraps authored body markup and executable scripts inside `<template id="lf-source">`,
and `boot()` in `../leaf.js` mounts the document's one Effect UI root on `<body>`,
drawing the page and, last, `.lf-chrome`, while the floating panel mounts inside chrome
without moving the page. Declared widget modules warm in
parallel and load via `Component.lazy` inside `Seat` (whose loading view draws an inert
`<tag>` showing its authored children while the module or initial page data loads, until
the widget draws its own), then authored `<script>` tags run in
document order inside `<head>`. Comments and drawing work
from `data-lf-upgraded`, and `../../skills/leaf/references/extending-leaf.md`,
"Connection and Effect lifetimes", says how a module keeps work off the presentation
path. Code outside the page waits on `pageReadiness`, through `wait_until_ready` in
Python, rather than combining the readiness stamps itself.

## Working on the runtime

A runtime or bundled widget module is TypeScript (`../../build/AGENTS.md` says how one
is compiled and served). Checks:
`pnpm run test:runtime` for what one module decides on its own (`tests/runtime/`), and
`pnpm run check:browser`, which strictly type-checks every maintained module with no
file pragma. Declare a new global, event detail or runtime element tag in
`../types/runtime-globals.d.ts`.
