# Effect UI Phase 4: Deferred follow-ups

The single-tree Effect UI cutover landed Phases 0–3: `<template id="lf-source">` delivery,
`AuthoredTree` + `Seat` rendering, `WidgetOutput`/`Kept`/`Views` reactive state, and full
removal of the legacy custom-element bridge (`element-integration.ts`, `prepaint.ts` body
painting, and page-facing widget properties/events).

This note records the unbuilt Phase 4 follow-ups and post-cutover simplifications, each a
separate decision for the maintainer.

## 1. Upstream local Effect UI seams

Request each local adaptation in `build/vendor.mjs` and `build/effect-ui-atom-batch.patch`
from `Effect-TS/effect` as `browser/AGENTS.md`, "Renderers", says a request goes out, and
delete the local seam once released:

- **`dom.js`**: HTML5 MathML namespace creation (`MATHML`, `inMath`, `fits`,
  `definitionURL`) and minimal `replaceData` text updates preserving selections.
- **`sharedRun.js` & `kernel.js`**: `byBound` WeakMap for `tree.drawn`, `dirty.byPath`
  for `renderAbove()` so lookups stay `O(depth)` instead of scanning every reader/dirty
  node, and `born.length = from` in `settle()` so settled lazy children do not retain
  removed nodes.
- **`effect-ui-atom-batch.patch`**: backport of `Effect-TS/effect#11585` (`Atom.batch`
  leaving unobserved lazy atoms stale until read).

### Watch: a `reads` atom that throws after mount

Leaf adds no workaround for this and has not filed it upstream. Raise it with
`Effect-TS/effect` only once a real widget hits it, because a synchronous `throw` inside a
pure `Atom.make` getter may count as a programmer defect, not an Effect bug.

On mount, `UiAtom` sends a throwing `reads` getter to the widget's own failure
(`data-lf-failed`, `.lf-error`, and a failure report naming the widget), as
`tests/runtime/effect-widget.test.mjs` checks. In effect 4.2.1, a throw while the
widget is already watching the atom behaves differently, for two reasons:

- `Atom.batch` rethrows the first failed rebuild to whatever code wrote the state, so it
  surfaces as an uncaught page error. Neither `widget-seat.ts` nor `effect-widget.ts`
  is on the stack, and the widget reports nothing.
- `Node.build()` calls `dropUnread(reads)` after a failed read, which detaches every
  parent atom the getter had not read yet. For example, if `lf-tabs`' `TabFacts` throws
  before it reads `comparisonChanges`, `TabFacts` unsubscribes from `comparisonState.atom`
  rather than recovering.

## 2. Consolidate chrome roots and retire legacy runtime owners

- Consolidate the remaining `mountChrome` roots and chrome custom elements (`LeafText`)
  into one chrome Effect UI root.
- Retire `AtomRead`, `state/kept.ts`, `documentStage`, `dom/focus.ts`, `dom/keyboard/`,
  and `records/thread/anchor-placement.ts`'s settle-on-read once chrome and widgets read
  Effect UI atoms directly.

## 3. Finish porting the margin card and margin clusters

- When the thread view is ported, pass `thread-preview.ts`'s thread to `ThreadView`
  as Effect UI props, replacing the `threadInputAtom` subscription (`presentThread`)
  that hands it over imperatively.
- Draw `margin-projection.ts`'s clusters as a keyed Effect UI collection.

## 4. Post-cutover simplifications (maintainer decisions)

- **Host attributes from widgets**: let widgets report host attributes to their `Seat`
  (as `WidgetOutput` reports outputs), retiring the `:has()` host-styling convention.
- **No-JS `--runtime` export painter**: decide whether `--runtime` exports still need
  server-side `mark_declared` painting when JS is disabled (default static export stays
  readable without JS).
- **Published site static HTML / SSR**: runtime-served pages (including `docs/` and
  `leaf.page`, built through `compose_document` → `<template id="lf-source">`) intentionally
  omit pre-JS body paint in this cutover; decide later whether `dev/leaf_dev/commands/site/_build.py`
  should emit build-time static HTML for `docs/` and `leaf.page` if no-JS readability or
  crawler previews are needed.
- **Code/math islands (`CodeBlock` Mount)**: replace the `<pre>` / `code.language-math`
  per-tag `Redressed` island table and `dressed` callback with one `CodeBlock` Mount.
