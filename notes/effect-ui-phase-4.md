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
  `definitionURL`) and minimal `replaceData` text updates preserving selections. The
  live-DOM equality guard in `setAttr` goes with a Leaf change instead (its ledger entry).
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

- Consolidate the remaining `mountChrome` roots and chrome custom elements (`LeafText`,
  `MarginClusterView`) into one chrome Effect UI root.
- Retire `AtomRead`, `state/kept.ts`, `regionPresenter`, `dom/focus.ts`, `dom/keyboard/`,
  and `records/thread/anchor-placement.ts`'s settle-on-read once chrome and widgets read
  Effect UI atoms directly.

## 3. Port the margin card with one owner of the user's place

Port `thread-preview.ts` and `margin-projection.ts`
(`browser/runtime/annotations/annotation-overlay/`) to Effect UI around one owner of
the user's place at a target: the passage, the thread, and whether focus is in the card
or beside it. The owner computes the place from the page's reading and the gesture.
The card's content and the focus are both drawn from that place, and focus moves once,
as an `HtmlCommand`, after the place is decided. Today several pieces each pick the
thread the card shows next and where focus goes, each by its own rule, and the user
loses their place wherever two rules disagree. The maintainer approved this design.
#7564 lists the pieces that decide today and the cases the port must pass.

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
