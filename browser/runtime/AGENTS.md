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

Every rendering callback runs in the one pass per frame that `lib/frame-pass.js` holds,
which the settled reading counts (`base/rendering.js`). A callback does its layout reads
before its writes. A forced style or layout read costs where it lays out again, lays out
hidden content (`../../notes/browser-support.md`, "A style read lays out a size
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
requests no frames. So whatever sets a state clears it when the width or gesture behind
it ends, and an absent value is a missing attribute. The margin departs from this by
design, since a new row fits around the rows already there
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

- A library module imports only `/vendor/` bundles and the modules beside it, so it
  loads in a document Leaf didn't compose; a stateless runtime helper it needs moves
  into the library. The runtime imports a library module by relative path and never
  re-exports one (lint, `../../eslint.config.mjs`).
- A package, a page or a render check imports a library module by its served path,
  `/runtime/lib/<module>.js`, which `$public-modules` in `kernel-registry.json` admits
  for every module of the directory (`../../tests/runtime/widget-api.test.mjs`).
- A prepared installation compiles the library into the chunk every page loads
  (`portableHomes` in `../../build/runtime-bundle.mjs`), so a library module imports
  lazily any `/vendor/` bundle the page's boot doesn't already load.
- A library module's header and doc comments are its whole documentation; the package
  references describe none of its functions.

### One writer for each fact

Each mutable fact has one authority and one writer in the browser. `applicationState`
(`state/semantic-state.js`) holds the authored initial values, the server's latest
reading and this tab's unresolved gestures as atoms that only its transitions write, and
derives every reading from them, frozen, holding no renderer nodes, promises or DOM
attributes; components read it through selectors and never write it (root `AGENTS.md`,
"The document starts state; the log changes it"). The state read once
(`readApplication`) is current at once; a selection is current once the outermost batch
around the writes that moved it has ended (`base/batched.js`), so code that writes state
reads a selection of what follows after its batch, not inside it. Add no second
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
counts it first measured (`MenuStatus`, `panel/menu-view.ts`). A value of Leaf's own
that several components read, or a presenter or another caller outside them, is read
through a selector of the state or, where none covers it, held in a state atom
(`base/state-atom.js`), and a value derived from those is computed where it is read. A
reader of such a value takes `get`, and a reading made once passes it `readAtom`, so a
reader has one name for both. Code that
changes such a value publishes the state or sets the atom and calls no renderer. Code
that needs the DOM a change leads to waits on the presentation promises
`state/semantic-state.js` gives, and decides no renderer's order. A fact the browser
holds, such as the selection or a field's caret, is kept in no atom: a reading asks the
DOM for it after reading its invalidation through `get` (`base/state-atom.js`,
"Invalidations"), so a press reads it as it stands.

Focus, scroll position, selection, open disclosures, a drag and layout stay out of the
log and live on their DOM node, so code that replaces a node carries them to its
replacement by the key the replacement uses. A revision draws its source in the
page's tree, which keeps each node whose key the revision keeps (`records/leaf-root.js`),
and `records/carry.js` carries what an element with an authored id holds where the
revision replaces the element. Delay the revision
only for a gesture in progress that has no value to carry, such as an open composer
(`features/version.js`).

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

Authored HTML paints at once, and the floating panel mounts over it without moving the
page. Prose, links and scrolling work while widgets upgrade; comments and drawing work
from `data-lf-upgraded`. `boot()` in `../leaf.js` runs startup's steps in order, each
relying on those before it, and `../../skills/leaf/references/extending-leaf.md`,
"Connection and Effect lifetimes", says how a module keeps work off the presentation
path. Code outside the page waits on `pageReadiness`, through `wait_until_ready` in
Python, rather than combining the readiness stamps itself.

## Working on the runtime

An Effect UI view draws a change a microtask after the call that asked for it, so code
that reads what a draw leaves waits on that draw's promise (`readings/effect-root.ts`).
A view's owner reads state through selections (`selectPart`) that return exactly what the
view draws and passes their answers as props, so the view draws again only when an
answer changes; a Mount that runs a writer which reads state runs it again from a
subscription to what the writer reads.

A runtime or bundled widget module is TypeScript, or JavaScript with JSDoc types until
it is rewritten (`../../build/AGENTS.md` says how one is compiled and served). Checks:
`pnpm run test:runtime` for what one module decides on its own (`tests/runtime/`), and
`pnpm run check:browser`, which strictly type-checks every maintained module with no
file pragma. Declare a new global, event detail or runtime element tag in
`../types/runtime-globals.d.ts`.
