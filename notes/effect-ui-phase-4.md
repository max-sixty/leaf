# Effect UI Phase 4: Deferred follow-ups

The single-tree Effect UI cutover landed Phases 0–3: `<template id="lf-source">` delivery,
`AuthoredTree` + `Seat` rendering, `WidgetOutput`/`Kept`/`Views` reactive state, and full
removal of the legacy custom-element bridge (`element-integration.ts`, `prepaint.ts` body
painting, and page-facing widget properties/events).

This note records the unbuilt Phase 4 follow-ups and post-cutover simplifications, each a
separate decision for the maintainer.

## 1. Upstream local Effect UI seams

Validate each local adaptation in `build/vendor.mjs` and `build/effect-ui-atom-batch.patch`
in production, upstream it to `Effect-TS/effect`, and delete the local seam once released:

- **`dom.js`**: HTML5 MathML namespace creation (`MATHML`, `inMath`, `fits`,
  `definitionURL`), minimal `replaceData` text updates preserving selections, and a
  live-DOM equality guard in `setAttr`.
- **`sharedRun.js` & `kernel.js`**: `byPath` owner index for `above()`, `byBound`
  WeakMap for `tree.drawn`, and `dirty.byPath` for `renderAbove()` so lookups stay
  `O(depth)` instead of scanning every owner/reader.
- **`effect-ui-atom-batch.patch`**: backport of `Effect-TS/effect#11585` (`Atom.batch`
  leaving unobserved lazy atoms stale until read).
- **`lazy.js`**: mount-before-unmount wake-order seam (only needed while `FallbackCarry`
  remains active; see §3 below).

## 2. Consolidate chrome roots and retire legacy runtime owners

- Consolidate the remaining `mountChrome` roots and chrome custom elements (`LeafText`,
  `MarginClusterView`, `FloatingPanel`) into one chrome Effect UI root.
- Retire `AtomRead`, `state/kept.ts`, `regionPresenter`, `dom/focus.ts`, `dom/keyboard/`,
  and `records/thread/anchor-placement.ts`'s settle-on-read once chrome and widgets read
  Effect UI atoms directly.

## 3. Post-cutover simplifications (maintainer decisions)

- **Inert widget stand-ins while loading**: mark a `Seat`'s loading/waiting-data authored
  fallback `inert` so controls cannot take focus or edits before the widget mounts. That
  deletes `FallbackCarry`, `beginScopedCarry` in `records/carry.ts`, and the `lazy.js`
  mount-order seam in `build/vendor.mjs`. Trade-off: authored controls inside a slow-loading
  widget do not accept input until the widget renders (modules already warm at boot).
- **Idiomatic `Seat` on `UiAtom.family`**: rebuild `SeatController` (`host/widget-seat.ts`)
  as a `UiAtom.family` keyed on `(scope, id)` with status in Model and one Mount per
  lifetime, replacing the hand-built mutable controller.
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
