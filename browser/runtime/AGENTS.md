# The browser runtime

This file holds the rules for `../leaf.js` and `browser/runtime/`.

## Runtime ownership

Each module owns one concern and states it in its header. Checks:
`../../.config/dependency-cruiser.mjs` for the routes through the import graph, eslint
for the import layers (`runtimeLayers` in `../../.config/eslint.config.mjs`) and literal import
paths, and knip (`../../.config/knip.js`) for import cycles.

The runtime runs only in a document Leaf composed, served or exported with the runtime,
after its prepaint, so no module carries a fallback for a document Leaf didn't compose.
A copy of a page that has to open without Leaf's runtime is exported without it
(`leaf page export`).

What a scroll changes that CSS can't follow is read again when the scroll
ends (`watchScrollEnds`), unless the reader would see it wrong until then; a reading
taken at each scroll writes only where its answer changes.

The target for a keystroke and for a wheel step is 12 ms of main-thread time each, on the
largest page `leaf-dev bench` generates. A wheel step on its `document` page is over that
in Chromium and in Firefox (#6479). Avoid a step that walks one of the page's collections
once for each member of another, and a style or layout pass forced once per element: each
grows with the square of the page.

Each DOM value has one writer, since two owners that set it in turn rewrite it whenever
either paints. A page's state depends on its present conditions, not on the path that
led there: resized back, it shows what it showed at that width; a surface opened and
closed leaves no nodes or listeners behind; a page nobody touches writes nothing and
requests no frames. So whatever sets a state clears it when the width or gesture
behind it ends, and an absent value is a missing attribute. The margin departs from this
by design, since a new row fits around the rows already there
(`annotations/annotation-overlay/margin-layout.js`).
Checks: `tests/write_watch.js` fails a write that changes nothing, and
`tests/e2e/journeys/render-check-fixtures.spec.ts` checks every corpus page, its
`scrollFindings` failing a value a scroll rewrites on every step.

### The public library

`lib/` holds the public library of stateless web utilities that pages and packages can
build on (`$public-modules` in `kernel-registry.json`): code that keeps none of the
page's state and calls no runtime owner. `shared/` holds internal pure modules outside
`$public-modules` that pages and packages cannot import: rules the server shares with the
browser ("Facts both runtimes know") and runtime-internal stateless helpers. A function
that reads the page's state, the registry or anything else Leaf composes belongs in its
owner behind `widget-api.js`, which gains a name only as `../../packages/AGENTS.md`, "A
widget's need of Leaf", says.

- A module of either directory imports only `/vendor/` bundles and modules of the two.
  A stateless helper a runtime owner needs moves into `shared/`, or into `lib/` when
  packages share it. The runtime imports `lib/` and `shared/` modules by relative path
  and never re-exports a `lib/` module (lint, `../../.config/eslint.config.mjs`).
- leaf.page compiles the public library into one chunk that every page's boot
  loads (the `lib` group in `../../build/runtime-bundle.ts`), so a `/vendor/` bundle a
  library module imports statically loads with every page, as the Markdown parser does
  (`lib/markdown.js`), and one only some pages need is imported lazily.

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
actions logged up to the version shown, as `invalidated` leaves them; a widget in a thread
message draws on its whole thread. An unresolved gesture adds only what it decides by
itself: a thread opened, the user's reply and its wait, whether a widget's own question
is answered, a refused send's words. It never changes where a workflow stands, even as time passes,
apart from that answer until the server's reading arrives, though a gesture taken back
before the server had it goes with the workflow it opens. On a refusal the browser
returns to the server's state.

A value only one component reads and writes lives in that component's `model`, drawn
under a key that changes when the value should reset, as the menu's head keeps the line
counts it first measured (`MenuStatus`, `panel/menu-view.ts`). A value several
components or owners read is a selection of `applicationState` (`selectPart`) or an
Effect Atom, and a value derived from those is an atom that reads them through `get`
(`Atom.make((get) => …)`, with `Atom.family` for one atom per key). Read such a value
inside the component, atom, or `Layer.effect` host service that uses it.

Focus, scroll position, selection, open disclosures, a drag and layout stay out of the
log and out of atoms and live on their DOM node; a reading that follows one reads its
invalidation through `get` (`base/state-atom.ts`, "Invalidations"). Code that replaces a
node carries them to its replacement by the key the replacement uses.

### One answer for each question

A question the runtime asks in many places has one owner, which every caller asks, since
a second copy drifts from it at the edges, such as under a stuck header or in a shadow
tree. Before writing or approving a predicate or measurement, look for its question in
`../AGENTS.md`, "The browser answers first", then find its owner in `owners.md`. A
change that creates an owner adds its row.

### Facts both runtimes know

A fact the server and the browser both use has one home. One runtime owns it and sends
it to the other as data, as the server sends its state in `/api/state`, whose type the
build generates from `../../server/serving/served-state.ts`; or the kernel
registry declares it and both read the serving Leaf's copy (`state/kernel-facts.js`).

A rule both runtimes apply is one pure module in `shared/` (or in `lib/` where packages
also import it, such as `lib/rank.ts`, or in `readings/` where it builds on kernel
facts, such as `readings/declared-marks.ts`, `readings/block-attributes.ts`, and
`readings/source-walk.ts`) that each imports, with no DOM, `/vendor/`, Node, Bun or
Effect import. Where the two hold the same material in different forms, the module takes
a small reader of the form, as `lib/element-title.ts` does. Share a case file
(`tests/*_cases.json`) only for what a module can't hold: a reading that depends on the
live DOM, such as quote search, or one the browser makes of an unsent gesture and the
server of its log.

## Startup and presentation

Code outside the page waits on `pageReadiness`, through `waitUntilReady`
(`server/render/readiness.ts`), rather than combining the readiness stamps itself.

## Working on the runtime

A runtime or bundled widget module is TypeScript (`../../build/AGENTS.md` says how it
is served). Checks:
`pnpm run test:runtime` for what one module decides on its own (`tests/runtime/`),
`wt lint` (which strictly type-checks every maintained module with no file pragma), and
`pnpm run check:browser` for committed bundles and generated outputs. Declare a new
global, event detail or runtime element tag in `../types/runtime-globals.ts`, or in
`../types/public-globals.ts` when public modules' types reference it.
