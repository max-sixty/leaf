# Page behavior

Write page scripts in a `<script>` tag, inline or under `page/` referenced as `/page/…`,
or from an external `http(s)://` URL. Leaf draws the page, then runs each script once, in
document order, from `<head>`. So a script sees the whole page, `document.write` does
nothing, and an inline handler like `onload` can fire before the function it calls is
defined (attach listeners from script instead). Once it has started them all, Leaf says
`DOMContentLoaded` again, and `load` if that has already fired, so code that starts on
either one works. A script that also starts at once starts twice.

A module script (`type="module"`) imports Leaf helpers from `/runtime/leaf.js`,
share keys from `/widgets/<tag>.js`, Floating UI from `/vendor/floating-ui.esm.js`, or
relative files inside `page/`. Each revision captures the non-hidden files under `page/`.
In `page/widgets/`, Leaf stores erasable TypeScript modules as `.js` and skips `.d.ts`
files. Any script fetches a data file there by the path the page would name it by, as
in `fetch("/page/data.json")`, and an export with `--runtime` answers it too.

Content- and style-only revisions update the open page in place. When you change a file
under `page/`, it shows wherever your markup names it, and each `<iframe>` in your markup
loads again when its file, or a file that one names, changes. A preview that loads again
starts over, without what the reader typed in it, and any other keeps its words and scroll. A
file whose name a preview's script puts together, as in `` `row-${n}.svg` ``, stays old there
until the preview's own HTML changes. A picture or preview your page's script put there stays
old until the script asks for it by another URL, such as one with a new query, so name it in
the markup where you can.
A change to the registry, to any captured JavaScript file under `page/` (a preview's or
a stripped `page/widgets/*.ts` included), or to a data file on a page with a script
reloads the page, which clears script variables but keeps reading position, drafts,
focus, and the state of each `<details>`, form control, hidden inputs included, and
`<video>` or `<audio>` with `controls`, that keeps its `id` in your markup. That state
is back before your script runs, and each form control the reader set then sends
`input`, so draw from them. A control your script writes as it starts, a `select` it fills
with options included, shows what the script wrote, and words the reader had typed there
join their unsent page comment. So write a first draft only into an empty field. Where one
form edits whichever item is picked, keep the pick and the edits as well, as in hidden
inputs with an `id`, and start from them. A playground keeps a hidden input only as a named
field of a form inside it, as its instructions say.

## A page script

For a table or list the reader can search and filter, use a widget such as `lf-filter`.
Controls that change what a preview shows, such as a state, a width or a scene to step
through, belong in a playground, whose fields also record the pick when the preview
compares a question's options (`authoring-comparisons.md`, "Options the user tries"). The
script draws what those controls drive.

Give what a script draws an element of its own that your markup leaves empty, such as a
`<tbody>` it fills. Leaf draws the rest of the page, and an element that both of them write
can show a mix of the two after a revision. Leaf typesets formulas and, under a theme such
as `ui`, colors code; for a `<pre><code class="language-…">` or formula your script
writes, call `highlightCode(element)` from `/runtime/leaf.js` once it's in the page.

Two other forms suit a larger part:

- **A custom element** (`customElements.define`, with any hyphenated tag that doesn't start
  with `lf-`) keeps the part's code together, and Leaf leaves what is inside it alone. When
  it draws asynchronously, dispatch a `PendingTaskEvent` (`pending-task`) so readiness and
  static export wait for it. Where its promise rejects, Leaf shows why in the element
  until it announces its next drawing.
- **A page widget** (`page/widgets/<tag>.js` or `.ts`) is a component in Leaf's
  framework, for a part that records the user's answer or follows a `data/` source
  (`extending-leaf.md`, "Widget components and lifecycle").

Leaf delivers each declared shadow root (`<template shadowrootmode>`) open, whatever mode
the template names, so that Leaf can draw the root and keep the words typed in it. A
script finds the root at `host.shadowRoot`.

Leaf asks this of page code:

- **Give each part you draw an `id`**: the user can point at anything you draw and ask
  about it, and unless they select words, you are told only the nearest element's `id`,
  with the mark's title or its place among the others, as `circle 14 of 62`. So
  draw a row, dot, block or region as its own element, with an `id` that says which it is
  and stays through redraws. Where your script sets an `id` only for an ARIA attribute,
  such as `aria-activedescendant`, start it with `lf-`, so that Leaf doesn't take it for a
  part. On a canvas or a photo that can be an empty box over the part that takes the
  pointer. Where the parts are too many to cover, or are places the user can zoom to, see
  `picture-parts.md`.
- **Hide a part so that Leaf can show it**: where your script shows one part at a time,
  such as a slide, a step or a tab, give each hidden part `hidden="until-found"`, which
  needs no CSS of yours. When one gets `beforematch`, which bubbles from it, show that
  part and hide the rest. Then a thread, a question's **Show**, a link and the browser's
  find all open the part they lead to, which they can't where CSS hides it.
- **Persist user answers through widgets**: send every answer through a widget that
  declares `verbs`, such as `lf-options`, `lf-draft`, a playground, or a page widget that
  calls `RecordAction` (`extending-verbs.md`).
- **Coordinate keyboard shortcuts**: put a page's shortcuts on `document` or `window`,
  without `capture`, where they hear only the keys Leaf leaves unhandled and none typed in
  Leaf's own comment, draft and search boxes. A listener with `capture` hears every key
  before Leaf does, so have it skip a key whose target is in
  `input, textarea, select, [contenteditable]`, which finds Leaf's boxes as well as the
  page's fields. Leaf listens after page elements, so calling `preventDefault()` on a
  focused element (or `body`) blocks Leaf's binding. Leaf leaves letters and digits to
  focused inputs, `select`, ARIA menu/tree/listbox/combobox roles, and
  `role="application"`. In a frame that shows one of the page's own files, Leaf takes only
  `c`, which comments on the frame. To keep `c` there, call `preventDefault()` from a
  listener on an element or the frame's `document`, or on its `window` if added before the
  frame loads.
- **Count a double click on a toggle once**: Leaf drops the second click of a double click
  on the page's own toggle (`aria-pressed`, `aria-checked`).
- **Survive in-place revisions**: attach listeners on `body`, which survives revisions and
  a widget drawing its element anew (as its code arrives, and as it fails or recovers),
  and act only on events whose target is in your own content, such as
  `event.target.closest("#board")`, since Leaf's panel stands in `body` too. Leaf also sends `lf-page-interface` to `document` after running the page's scripts and
  after each in-place revision, so one listener for it can draw and bind to new elements
  both times. Fill a form's fields as the script starts, not in that listener, which would
  write over the user's settings at each revision.
- **Keep preview changes local**: to show a part of a preview, call `scrollTo` on the box or
  frame window that holds it, and move focus with `focus({ preventScroll: true })`.
  `scrollIntoView()` and a plain `focus()` can also move the whole page, even when called
  inside an embedded frame. Take the user to a section with a link to its `id`: Leaf puts
  the page back when a script scrolls it just after the user sets a control, such as a
  radio.
- **Keep the control the user pressed**: a redraw that replaces, hides or disables it
  drops their keyboard focus, and their next Space scrolls the page. Change that element in
  place, and where it can go no further, give it `aria-disabled`, leave it in view and
  ignore the press.
- **Place focus, reveal and ask for frames through Leaf**: in the page's own scripts, put
  focus with `Focus.to(node, "move")` and reveal with `scrollIntoView(node)`, both from
  `/runtime/leaf.js`, since a plain `focus()` reads as the user's own move. Ask for a frame
  with `nextRender` or `nextFrame`, and for motion that plays until the user stops it with
  `nextAnimation`, from `/runtime/lib/frame-pass.js`, so Leaf can tell when the page has
  come to rest.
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

Leaf draws each `title` as its own tooltip. To keep the browser's from showing as well, it
empties the attribute while the pointer is on the element, and puts it back as the pointer
leaves or presses. So keep words or a state that a script or a selector like
`[title="Delete"]:hover` reads in a `data-*` attribute of your own. A title you write
meanwhile stays.

Keep controls and content still and the same size while text or preview states change.

`leaf page check` opens the page in a browser, failing on uncaught exceptions, rejected
promises, or draw failures, and presses nothing. `leaf page check --render` additionally
samples desktop preview and comparison switches (`preview-shift`), unlike `leaf package
check --render`, which exercises every widget control (`extending-leaf.md`, "Checking
before handoff"). Exercise narrow widths and custom gesture- or timer-triggered paths
with `leaf page try` unless the task excludes them, to confirm controls and content don't
shift.

External `http(s)://` assets work online only; copy static assets under `page/`. Keep
values that change apart from the page, such as a running system's readings, in `data/`
sources that a process outside the conversation replaces with `leaf data set`, so the
values reach the page without passing through your context (`extending-leaf.md`, "State,
data, and coordination"). Draw them with a selected package's widget where its data
contract fits them, as the monitoring package's `lf-metric` draws a reading's number,
bar or sparkline, and declare a contract or widget of your own only where no package's
fits. Read typed data and media through Leaf or browser APIs without turning their
contents into source code or markup.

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
