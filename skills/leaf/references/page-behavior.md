# Page behavior

Write page scripts in a `<script>` tag, inline or under `page/` referenced as `/page/…`,
or from an external `http(s)://` URL. Leaf mounts the page's body from
`<template id="lf-source">` into one Effect UI tree, then runs every authored script once
in document order inside `<head>` after first commit. `document.write` is a no-op,
scripts see the mounted body, and inline HTML handlers like `onload` can race
definitions (attach listeners from script instead). A script runs after the document
has parsed, so one that waits for `DOMContentLoaded` or `load` checks
`document.readyState` first, as on any page.

A module script (`type="module"`) imports Leaf helpers from `/runtime/widget-api.js`,
share keys from `/widgets/<tag>.js`, Floating UI from `/vendor/floating-ui.esm.js`, or
relative files inside `page/`. Every non-hidden file under `page/` is captured with each
revision; fetch them relative to a module under `page/` (`fetch(new URL("./data.json",
import.meta.url))`), noting that static exports cannot serve fetched files.

Content- and style-only revisions update the open page in place (preserving untouched DOM
nodes and control state); JavaScript or registry changes reload the page (preserving
reading position, drafts, focus, and state on elements that keep their `id` and tag, while
resetting module memory).

## A page script

A part that a script draws, such as a filtered log, an animation or a readout, goes in an
element of its own. There are two kinds:

- **A custom element you define (`customElements.define`)** is ordinary web code. Use any
  hyphenated tag absent from the composed registry (for example `<spring-demo>`). Leaf
  renders the host, sets the markup you wrote inside it once, and never changes it
  again, so `connectedCallback` can draw there with `innerHTML`, SVG, a canvas or a
  library. The user can comment on the words and rows it draws. Give each row an `id`, so
  that a comment on the row stays with it through redraws. When drawing runs
  asynchronously, dispatch a `PendingTaskEvent` (`pending-task`) so readiness and static
  export wait for it.
- **A page widget (`page/widgets/<tag>.js`)** is a component in Leaf's framework. It suits
  a part that records the user's answer or follows a `data/` source. Declare the tag in
  `page/registry.json` and export `defineWidget(tag, Component, options)` as `default`
  (`extending-leaf.md`, "Widget components and lifecycle"). Leaf loads it through `Seat`
  and composes it with Effect UI shares (importing share keys from `/widgets/<tag>.js`),
  declared `inputs`/`outputs`, passages, and live revisions.

Leaf draws the rest of the page's markup itself, so a script outside those elements may
read the DOM, measure geometry, listen to events, and perform user-level acts (focus,
click, fullscreen, media playback), without adding, removing, moving, restyling, or
rewriting nodes (`page check --render` reports DOM mutations on authored plain elements).

Leaf asks four things of page code:

- **Persist user answers through widgets**: send anything the agent must receive via a
  playground's `PlaygroundShare` slices or actions (the playground package's author
  instructions), `lf-options`, `lf-draft`, or a page widget calling `RecordAction`
  (`extending-leaf.md`, "Verbs, `state`, obligations, and bound data"). State kept in
  memory or `localStorage` never reaches the log.
- **Coordinate keyboard shortcuts**: Leaf listens after page elements, so calling
  `preventDefault()` on a focused element (or `body`) blocks Leaf's binding, while
  `document`/`window` listeners hear only keys Leaf leaves unhandled. Leaf leaves letters
  and digits to focused inputs, `select`, ARIA menu/tree/listbox/combobox roles, and
  `role="application"`, and stops keys typed inside Leaf's own comment/draft/search
  boxes. Declared page widgets register shortcuts in Leaf's command reference with
  `Contribute` (`extending-leaf.md`, "Commands and keyboard routes").
- **Survive in-place revisions**: attach listeners on `body`, which survives revisions,
  or re-bind when `lf-page-interface` fires on `document`.
- **Respect reduced motion**: animate in JS with `motion()` and curb page CSS animations
  under `@media (prefers-reduced-motion: reduce)`.

Do not drive declared Leaf widgets through imperative JS properties (such as `.values`,
`.instruction`, or `.renderFrame`), synthetic widget `change` events,
or `customElements.whenDefined`. Use ancestor Effect UI shares, declared `inputs` and
`outputs`, or HTML attributes instead.

Avoid depending on Leaf's `data-lf-*` attributes on page elements in page CSS or scripts.
See `page-layout.md`, "Space for changing text" for dynamic labels. A page widget showing
obligations in its own layout reads them with `readObligations(get, regionId)` and issues
`Navigate` from `update` (`extending-leaf.md`).

`leaf page check` opens the page in Chrome whenever it has page scripts, page widgets, or
browser-drawn widgets (charts, screenshot pairs), failing on uncaught exceptions, rejected
promises, or draw failures. It presses nothing, unlike `leaf package check --render`
(`extending-leaf.md`, "Checking before handoff"), so exercise gesture- and timer-triggered
paths yourself across desktop and narrow widths to confirm controls and content don't
shift.

Override or extend declarations per page in `page/registry.json` and widget modules in
`page/widgets/<tag>.js`; promote behaviour, styling, or vocabulary to a package only when
reused across pages. External `http(s)://` assets work online only; copy static assets
under `page/`. Keep values that change apart from the page, such as a running system's
readings, in `data/` sources that a process outside the conversation replaces with
`leaf data set`, so the values reach the page without passing through your context
(`extending-leaf.md`, "State, data, and coordination"). Draw them with a selected
package's widget where its data contract fits them, as the monitoring package's
`lf-metric` draws a reading's number, bar or sparkline, and declare a contract or widget
of your own only where no package's fits. Read typed data and media through Leaf or
browser APIs without turning their contents into source code or markup.
