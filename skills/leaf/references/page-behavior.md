# Page behavior

Write page scripts in a `<script>` tag, inline or under `page/` referenced as
`/page/…`, or from another server. Leaf mounts the page's body from
`<template id="lf-source">` into one Effect UI tree, then runs every authored script
once in document order inside `<head>` after first commit. `document.write` does
nothing, and a script sees the mounted body. A script that imports is a module
(`type="module"`), and its relative imports stay within `page/`. A module imports Leaf's
helpers from `/runtime/widget-api.js`, share keys from `/widgets/<tag>.js`, and the
bundled Floating UI library from `/vendor/floating-ui.esm.js`.

Each revision saves every file under `page/` with the markup, except hidden ones, so
page code can fetch any of them, such as JSON, CSV, text, images, fonts or wasm. Name a
file relative to the module that fetches it, `fetch(new URL("./data.json",
import.meta.url))`: a URL relative to the document reaches no page file, so fetch from a
module under `page/` rather than an inline script. An export doesn't serve page files
to fetch, so a page that fetches them works only while served.

When you change only content and style, the open page updates in place: every element
you left alone keeps its node and the user's state in it, and a widget you changed keeps
its element and draws again.
When you change the registry or JavaScript, the page reloads. Leaf restores reading
position, unsent drafts, and focus and control state for elements that keep their id and
tag, but module state is lost.

## A page script

Because Leaf's Effect UI tree owns the page's authored DOM, page scripts outside an
undeclared custom element may read the DOM, measure geometry, listen to events, and
perform user-level acts (focus, click, fullscreen, media playback), without adding,
removing, moving, restyling, or rewriting authored or drawn nodes (`page check --render`
reports DOM mutations on authored plain elements).

When page code needs to draw interactive UI, animations, or derived readouts, choose
one of two routes:

- **A declared page widget (`page/widgets/<tag>.js`):** declare the tag in
  `page/registry.json` and export `defineWidget(tag, Component, options)` as `default`
  from `page/widgets/<tag>.js` (`extending-leaf.md`, "Widget components and lifecycle").
  Leaf loads it through `Seat` and composes it with Effect UI shares (importing share
  keys from `/widgets/<tag>.js`), declared `inputs`/`outputs`, passages, and live
  revisions.
- **An undeclared custom element (`customElements.define`):** use any hyphenated tag
  absent from the composed registry (for example `<spring-demo>`). Leaf renders the
  empty host element, runs `element.setHTMLUnsafe(innerMarkup)` once, and never diffs
  inside it, so `connectedCallback` owns everything inside that subtree (canvas, SVG,
  DOM controls, animation frames). When drawing runs asynchronously, dispatch a
  `PendingTaskEvent` (`pending-task`) so readiness and static export wait for it.
  Passage anchors inside an undeclared custom element resolve only by visible words and
  do not survive replacement.

Leaf asks four things of page code:

- Send whatever the agent must hear through a widget, such as a playground's
  `PlaygroundShare` slices or actions (the playground package's author instructions),
  `lf-options`, `lf-draft`, or a page widget that records it with `RecordAction`
  (`extending-leaf.md`, "Verbs, `state`, obligations, and bound data"). State a script or
  undeclared custom element keeps in memory or `localStorage` never reaches the log.
- Leaf hears a key after the listeners on the page's elements, so a listener on an
  element, `body` included, that prevents a key pressed with focus inside it keeps the
  key from Leaf, and a listener on the document or the window hears only a key Leaf
  leaves. Leaf leaves letters and digits to a focused field or `select`, and to a focused
  widget that types ahead: an element whose `role` is a menu, menu item, tree, tree item,
  listbox, option or combobox, or anything inside `role="application"`. A key typed into
  a Leaf comment box, draft editor or search box stops at that box, so the page's
  listeners never hear it bubble. Declared page widgets register shortcuts in Leaf's
  command reference with `Contribute` (`extending-leaf.md`, "Commands and keyboard
  routes").
- A revision that changes only content updates the page in place without running
  scripts again, so an element it adds has none of the listeners a script attached.
  Listen on `body`, which survives revisions, or re-attach listeners when
  `lf-page-interface` fires on `document`.
- Animate from JavaScript through `motion()`, which skips the animation for a user who
  asked for less motion. Leaf stops only its own CSS motion for that user, so stop or
  shorten the page's under `@media (prefers-reduced-motion: reduce)`.

Do not drive declared Leaf widgets through imperative JS properties (such as `.values`,
`.instruction`, `.threadTarget`, or `.renderFrame`), synthetic widget `change` events,
or `customElements.whenDefined`. Use ancestor Effect UI shares, declared `inputs` and
`outputs`, or HTML attributes instead.

Leaf writes `data-lf-*` attributes on the page's elements, such as on each element
holding commented words. A script that reads, copies or observes attributes meets them,
so don't make page CSS or scripts depend on them.

The rest of `/runtime/widget-api.js` is there where its helpers save work;
`extending-leaf.md` covers widgets and runtime helpers. For text that changes during an
interaction, read `page-layout.md`, "Space for changing text".

A page widget that shows the obligations in each card or section of its own layout reads
them from Leaf (`readObligations(get, regionId)`) and issues `Navigate` from `update`
(`extending-leaf.md`).

`leaf page check` opens the page once in the host's browser when it has code of its own,
such as a script or a page widget, or places a widget whose module reads what no static
check opens: a data widget such as a chart, or a screenshot pair's images. It fails on any
uncaught exception or rejected promise, naming the source location, and on any widget
that couldn't draw. Code that runs only after a gesture or a timer isn't reached.
Operate those paths through their final result before handover. Compare the positions
and sizes of the controls and content the reader is using through those states,
including at a narrow width; a settled screenshot cannot show whether changing
feedback moved them.

`page/registry.json` adds declarations in the package registry format; an element entry
there replaces the layer's entry for that tag. `page/widgets/<tag>.js` replaces a
package's module for that tag, with or without a page declaration.

Use a package when behavior, styling or vocabulary is reused across pages; a one-page
explorer or playground keeps its code in `page/`.

A script, stylesheet, font, image or frame can also come from another server by its
absolute `http(s)://` URL, and page code can fetch from anywhere, but these load only
while the user is online. Save a file the page reads as it is under `page/`. Data you
will replace while the page stays open, such as a current status or query result, goes
in a `data/` source instead (`extending-leaf.md`, "State, data, and coordination"): it reaches
the open page without a new revision, is checked against its contract, and an export
keeps it.

Read typed data and media through their Leaf or browser APIs. Never turn their contents
into source code or markup.
