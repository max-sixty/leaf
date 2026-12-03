# Dependencies to consider

Maintained libraries that could replace or extend something in Leaf, recorded when a
prototype or close reading has shown what adopting each would cost. An entry is a lead
with its evidence, not a decision; adopting one is a change of its own, under root
`AGENTS.md`, "Use dependencies". Remove an entry once Leaf adopts the library or the
lead goes stale.

## DialKit

[DialKit](https://github.com/joshpuckett/dialkit) (MIT) generates a control panel from
a config, as `lf-playground` does. Its controls include spring, easing and XY-pad
editors Leaf can't draw with native inputs. Its `dialkit/vanilla` build has no runtime
dependencies.

A 2026-10-27 prototype (branch `agent-ab749e1dc55a3fa1a`) drew playground controls
with v2.1.0 and added a `kind="easing"` control. The playground kept owning the
values, and presets, Reset, Undo choice and submission all worked. Leaf's content
security policy didn't block it. What it cost:

- 26 KB gzipped (110 KB raw, about 65 KB of it its stylesheet), or 20 KB for the easing
  editor alone. It loads only on a playground that holds a DialKit control.
- 15–23 redundant DOM writes per page, which Leaf's write watch rejects. A fix that
  writes only changed values is ready on the fork
  [max-sixty/dialkit](https://github.com/max-sixty/dialkit/tree/skip-unchanged-dom-writes),
  not yet proposed upstream; with it, the watch reports 0.
- Drawing Leaf's existing range, toggle and choice kinds with it regressed: segments
  don't wrap, a range's unit disappears, vertical swipes over a slider don't scroll on
  phones, and its inline transitions ignore reduced motion.

For the existing kinds it is mostly a different way of drawing the same values, and
CSS on the native inputs can reach the same density. The case for adopting it is the
editors, once a page needs to decide motion. Firefox and WebKit were not probed.

## UI SDK

[UI SDK](https://github.com/vercel-labs/ui) (Apache-2.0, `@ui-sdk/*` 0.1.0-beta.1,
first published 2026-11-12) is a library of interaction behaviors with no runtime
dependencies: roving focus, popups with layered dismissal, typeahead, drag and drop
and keyboard shortcuts, with adapters for React, Vue, Svelte, Solid and web
components. It also ships an agent bridge that reads and operates its components, and
`checkPattern`, which checks a rendered widget against its WAI-ARIA Authoring
Practices pattern. Read, and probed in Chromium, on 2026-11-12.

- **Leaf's runtime.** Leaf's popups use the platform (popover, `<dialog>`, CSS anchor
  positioning), and one keyboard register drives dispatch, menus, the command
  reference and `aria-keyshortcuts`. Adopting UI SDK there would add a second owner
  for keys, Escape, positioning and component state.
- **Page code.** A page can load its web components today with
  `<script type="module" src="https://ui-sdk.dev/web@0.1.0-beta.1.js">`, online only.
  Its select, tabs, menu, dialog and tooltip work inside Leaf, since Leaf takes no step
  for a key a page element prevented, and lets go of a page control only after the
  page's listeners on the document have had Escape, where UI SDK hears it to dismiss a
  layer (`browser/runtime/panel/page-keys/controller.js`). A letter or digit typed in a menu,
  tree, listbox or select-only combobox reaches the widget's typeahead, and Leaf's page
  letters work again once focus leaves it (`browser/runtime/dom/keyboard/text-entry.js`). Their
  values reach the event log only where page code passes them to a playground
  contributor or to a widget that records them.
  Each component's entry measures 13–53 KB gzipped on its own, by the repository's
  `size-budget.json`.
- **`checkPattern`** (`@ui-sdk/core/testing`, marked experimental). Run on eight
  examples through `leaf-dev probe --journey` (`/developing-leaf`'s
  `references/external-ui-skills.md` has the command), it found four defects in
  controls Leaf draws: `lf-tabs` gave its tablist no accessible name; the margin's
  `role="toolbar"` held up to 15 tab stops, and ArrowRight, ArrowDown, Home and End
  from its first entry moved nothing; the playground's choice cards put Enlarge buttons
  inside a `radiogroup`; and Pierre's file tree puts its search field inside
  `role="tree"`, which axe-core reports as `aria-required-children` on `@pierre/trees`
  1.0.0. The first three are fixed (#5948). It also reported problems that weren't
  there. It presses keys with synthetic events, which don't move focus
  between native radios; it reads `aria-controls` as an attribute and misses a
  reference set through `ariaControlsElements`; and it reads focus from
  `document.activeElement`, which stops at a shadow host. A role on an element in a
  shadow root whose items are slotted, as Web Awesome's radio group is, reads as
  owning none of them, and Web Awesome's slider and select ignore its synthetic keys.
  Those false reports keep it out of `page check`.
- **Against Web Awesome** (measured 2026-11-14). Leaf's vendored Web Awesome 3.14.0
  and UI SDK 0.1.0-beta.1, side by side on a plain page in Chromium and Firefox: the
  radio group, button radio group, slider, select and tooltip behave the same under
  real keys, expose the same accessibility tree, and axe-core reports no violation in
  either. Leaf later retired Web Awesome's JavaScript runtime altogether in favour of
  native controls and `effect/ui/kit`, keeping only Web Awesome's build-time CSS
  projections.

## Effect UI Kit

`effect/ui/kit` (shipped in `effect` 4.2.0, MIT, already vendored in
`browser/vendor/effect-ui.js`) provides 55 headless Effect UI components (ARIA wiring,
roving focus, pointer drag, dismissal, floating positioning, virtualization). Read,
audited against Leaf's browser runtime and bundled packages, and bundle-measured on
2026-12-02 (`esbuild --bundle --format=esm --minify --conditions=production` over the
702.2 KB raw / 236.3 KB gzip `effect-ui.js` base).

- **Adopted.** Leaf adopted `RadioGroup` (+8.3 KB raw / +2.8 KB gzip standalone) in
  `browser/runtime/lib/controls.ts` across `lf-shot`, `lf-dial`, `lf-trace` and
  `lf-trace-compare`, and `Slider` (+11.6 KB raw / +4.3 KB gzip standalone; combined
  delta on `browser/vendor/effect-ui.js`: +18.4 KB raw / +6.4 KB gzip, 702.3 → 720.6
  KB raw, 236.3 → 242.8 KB gzip) in `lf-shot` to replace `<wa-comparison>`, retiring
  the 315.9 KB raw / 77.3 KB gzip Web Awesome JS + Lit bundles. `RadioGroup` routes
  focus through `HtmlCommand.Focus` (Leaf's `Html.Host` → `focusDestination`), and
  `Slider` renders a light-DOM `<input type="range">` with `--slider-thumb-position`,
  RTL reversal and pointer-then-key focus visibility (its `TrackPointer` mount calls
  `input.focus()`/`input.blur()` directly with window-capture focus-event suppression,
  which Leaf's `keydown` repaint tracks).
- **Keep on the platform and Leaf's runtime.** Most other kit modules duplicate
  mechanisms Leaf already owns or relies on the browser for:
  - **Overlays & popups** (`Dialog` +8.9 KB, `Popover` +19.1 KB, `Menu` +24.6 KB,
    `Tooltip + PreviewCard` +15.0 KB, `Dismissal` +1.5 KB, `Positioning` +6.8 KB gzip):
    Leaf's modals, menus and hints use native `<dialog>`, `popover="auto"`,
    `popover="hint"`, CSS `anchor()`, Leaf's `browser/runtime/dom/keyboard/` register
    and layer stack (`keyboard/layer-stack.ts`), and its focus owner
    (`dom/focus.ts`, `focus-holds.ts`, `focus-paint.ts`). Kit overlays register direct
    `window` `keydown` / `Escape` listeners and call raw `element.focus()`, bypassing
    Leaf's focus policy and keyboard register (and pulling in `Positioning` duplicates
    Leaf's patched `@floating-ui/dom` zoom handling).
  - **Disclosures & tabs** (`Collapsible + Accordion` +3.5 KB, `Tabs` +4.8 KB gzip):
    native `<details>`/`<summary>` already handles disclosures; `lf-tabs` owns
    light-DOM `lf-tab` slot composition, keyboard-register scope integration and
    scroll-position persistence (`rove` in `browser/runtime/lib/roving.ts`).
  - **Kanban drag** (`SortableList` +3.0 KB gzip): uses HTML5 `draggable`, which
    conflicts with Firefox text-selection drags inside cards, and targets single-list
    reordering rather than `lf-board`'s cross-column move + keyboard grab mode.
  - **Card deck swipe** (`Swipe` +1.6 KB gzip): a swipe-to-dismiss mount (`TrackSwipe`)
    rather than `lf-deck`'s pointer+touch card stack with commit/spring/undo semantics.
  - **Virtualization & future widgets** (`VirtualList` +8.1 KB, `Combobox` +22.1 KB,
    `Select` +18.5 KB, `ToggleGroup + Toolbar` +3.2 KB, `FileDrop` +1.1 KB gzip; all 55
    modules together +136.1 KB gzip): not needed by current surfaces (`lf-activity` and
    `lf-log` are small lists; `lf-trace` filters inline). Worth revisiting if a new
    package needs a large virtualized list, searchable combobox or custom multi-select
    without re-introducing a second UI runtime — provided focus and Escape still route
    through Leaf's `Html.Host` and keyboard register.
