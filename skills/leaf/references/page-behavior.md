# Page behavior

Write page scripts in a `<script>` tag, inline or under `page/` referenced as `/page/…`,
or from an external `http(s)://` URL. Leaf draws the page, then runs each script once, in
document order, from `<head>`. So a script sees the whole page, `document.write` does
nothing, and an inline handler like `onload` can fire before the function it calls is
defined (attach listeners from script instead). The document has already parsed, so a script
that waits for `DOMContentLoaded` or `load` checks `document.readyState` first, as on any
page.

A module script (`type="module"`) imports Leaf helpers from `/runtime/widget-api.js`,
share keys from `/widgets/<tag>.js`, Floating UI from `/vendor/floating-ui.esm.js`, or
relative files inside `page/`. Every non-hidden file under `page/` is captured with each
revision. Any script fetches a data file there by the path the page would name it by, as
in `fetch("/page/data.json")`, and an export with `--runtime` answers it too.

Content- and style-only revisions update the open page in place. When you change a file
under `page/`, it shows wherever your markup names it, and each `<iframe>` whose page uses
it loads again. A preview that loads again starts over, without what the reader typed in it.
One that uses none of the changed files keeps its words and scroll, and a file it asks for
later by a relative path comes as it was when the preview loaded, so name such a file from
`/page/`. A preview with `sandbox` but not `allow-same-origin` loads again only when its own
HTML changes. A picture your page's script drew stays old until the script asks for it by
another URL, such as one with a new query. Data it fetched stays old until it fetches again.
A change to the registry or to any JavaScript file under `page/`, a preview's included,
reloads the page, which clears script variables but keeps reading position, drafts, focus,
and the state of each `<details>` and form control, hidden inputs included, that keeps its
`id` in your markup. That state is back before your script runs, so keep what the reader
sets in those elements and draw from them.

## A page script

For a list the reader can search and filter by fields, use a widget such as `lf-filter`.
Controls that change what a preview shows, such as a state, a width or a scene to step
through, belong in a playground, whose fields also record the pick when the preview
compares a question's options (`authoring-on-me.md`, "What a question holds"). The script
draws what those controls drive.

Give what a script draws an element of its own that your markup leaves empty, such as a
`<tbody>` it fills. Leaf draws the rest of the page, and an element that both of them write
can show a mix of the two after a revision. Leaf colours the code blocks and typesets the
formulas it draws; for a `<pre><code class="language-…">` or a formula your script writes,
call `dressCode(element)` from `/runtime/widget-api.js` once it stands in the page.

Two other forms suit a larger part:

- **A custom element** (`customElements.define`, with any hyphenated tag that doesn't start
  with `lf-`) keeps the part's code together, and Leaf leaves what is inside it alone. When
  it draws asynchronously, dispatch a `PendingTaskEvent` (`pending-task`) so readiness and
  static export wait for it. Where its promise rejects, Leaf shows why in the element
  until it announces its next drawing.
- **A page widget** (`page/widgets/<tag>.js`) is a component in Leaf's framework, for a part
  that records the user's answer or follows a `data/` source (`extending-leaf.md`, "Widget
  components and lifecycle").

Leaf delivers each declared shadow root (`<template shadowrootmode>`) open, whatever mode
the template names, so that Leaf can draw the root and keep the words typed in it. A
script finds the root at `host.shadowRoot`.

Leaf asks five things of page code:

- **Give each part you draw an `id`**: the user can point at anything you draw and ask
  about it, and unless they select words, you are told only the nearest element's `id`. So
  draw a row, dot, block or region as its own element, with an `id` that says which it is
  and stays through redraws. On a canvas or a photo that can be an empty box over the part
  that takes the pointer. Where the parts are too many to cover, or are places the user can
  zoom to, see `picture-parts.md`.
- **Persist user answers through widgets**: send anything the agent must receive through
  a widget that declares `verbs`, such as `lf-options`, `lf-draft`, a playground, or a
  page widget that calls `RecordAction` (`extending-leaf.md`, "Verbs, `state`,
  questions, and bound data"). State kept in memory or `localStorage` never reaches the
  log.
- **Coordinate keyboard shortcuts**: Leaf listens after page elements, so calling
  `preventDefault()` on a focused element (or `body`) blocks Leaf's binding, while
  `document`/`window` listeners hear only keys Leaf leaves unhandled. Leaf leaves letters
  and digits to focused inputs, `select`, ARIA menu/tree/listbox/combobox roles, and
  `role="application"`, and stops keys typed inside Leaf's own comment/draft/search
  boxes. Declared page widgets give Leaf's command reference their shortcuts with
  `withKeys` (`extending-leaf.md`, "Commands and keyboard routes").
- **Survive in-place revisions**: attach listeners on `body`, which survives revisions and
  a widget drawing its element anew (as its code arrives, and as it fails or recovers),
  and act only on events whose target is in your own content, such as
  `event.target.closest("#board")`, since Leaf's panel stands in `body` too. Leaf also sends `lf-page-interface` to `document` after running the page's scripts and
  after each in-place revision, so one listener for it can draw and bind to new elements
  both times. Fill a form's fields as the script starts, not in that listener, which would
  write over the user's settings at each revision.
- **Respect reduced motion**: animate in JS with `motion()` and curb page CSS animations
  under `@media (prefers-reduced-motion: reduce)`.

Add to the page inside your own elements: replacing `document.body.innerHTML` deletes
Leaf's panel until a reload, and an element appended to `body` at the largest `z-index`
covers it.

Leave what a Leaf widget draws to the widget, and do not drive one through undocumented
JS properties, synthetic widget events, or `customElements.whenDefined`. Coordinate
through HTML attributes, Invoker Commands (`commandfor`/`command`), declared `inputs` and
`outputs`, or documented Effect UI shares instead.

Page CSS and scripts can use a `data-lf-*` attribute that a package's instructions
document. The others are Leaf's own and change without notice.

When dynamic labels or preview states shift controls or trigger `preview-shift`, see
`page-margins-and-layers.md`, "Space for changing text". A page widget showing
questions and tasks in its own layout reads them with `readWork(get, regionId)` and issues
`Navigate` from `update` (`extending-leaf.md`).

`leaf page check` opens the page in a browser, failing on uncaught exceptions, rejected
promises, or draw failures, and presses nothing. `leaf page check --render` additionally
samples desktop preview and comparison switches (`preview-shift`), unlike `leaf package
check --render`, which exercises every widget control (`extending-leaf.md`, "Checking
before handoff"). Exercise narrow widths and custom gesture- or timer-triggered paths
yourself unless the task excludes them, to confirm controls and content don't shift.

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

## Follow widget state

When a page script derives markup from a widget's state, read the widget's documented
reflected attributes rather than listening for `click` or `input`, so the markup follows
clicks, keyboard shortcuts, presets, Reset, Undo, reload, and other browser tabs. Watch them
with one `MutationObserver`, started and drawn from an `lf-page-interface` listener, since a
revision can draw the widget anew (observing the same element again adds no second
callback). Register the listener before any top-level `await`, which Leaf doesn't wait for:

```html
<p id="fired-count"></p>
<script type="module">
  const FIRED = { 0.5: 31, 1: 12, 2: 4 };
  const host = () => document.getElementById("alert-playground");

  function draw() {
    const threshold = host().getAttribute("data-lf-playground-field-5xx-threshold");
    document.getElementById("fired-count").textContent =
      `Would have fired ${FIRED[threshold]} times`;
  }

  const observer = new MutationObserver(draw);
  document.addEventListener("lf-page-interface", () => {
    observer.observe(host(), { attributes: true });
    draw();
  });
</script>
```

Where the attribute sits on elements inside the widget, such as `selected` on each
`lf-option`, observe the widget, or an element around several widgets, with
`{ subtree: true, childList: true, attributeFilter: ["selected"] }`, and keep the script's
output outside it, since `childList` also hears the script's own writes.
