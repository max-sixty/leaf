# Live samples

Show working widgets inline, beside a gutter, in a live sample, such as
`<lf-sample interactive>`. Its contents belong to the surrounding page: choices and
edits use that page's event log and Undo, and comments reach the same agent. Its widgets demonstrate
rather than ask, so none of them goes on On Me. Give every widget its own page-wide
id. This mode has no inner page, panel, Reset or Full view controls:

```html
<lf-sample id="delivery-sample" interactive label="Delivery choices">
  <lf-options id="delivery-choice">
    <lf-option id="delivery-standard">Standard delivery</lf-option>
    <lf-option id="delivery-express">Express delivery</lf-option>
  </lf-options>
</lf-sample>
```

Without `interactive` or a template, the contents are quoted and take no input. A
sample whose one direct child is a `template[data-sample]` is an isolated live page
instead: the user operates a complete Leaf page inside the surrounding page. Give both
the sample and the template stable ids, and put the sample page's content and styles
directly in the template. The sample is a column page unless the template's `class`
names another Layout, such as `class="layout-workspace density-working"`:

```html
<lf-sample id="practice" label="practice release note">
  <template id="practice-page" data-sample>
    <h1>Weekend service</h1>
    <p id="service-note">The sample shuttle runs every hour.</p>
  </template>
</lf-sample>
```

Put only the demonstrated page inside the template; labels, your own controls and
instructions for using the sample go outside it.

The sample uses the parent's layer and has its own event log, so its decisions and
comments never reach the parent's log or On Me. Its page starts as the sample nears
the window, so a page can hold many samples and load only those the user reaches; one
in a shut tab or a closed disclosure starts as it opens. Until then its frame stands
empty, and the browser's Find can't reach its text. When the sample is
about the window itself, such as Leaf's panel and its views, add the boolean `window`
attribute to show a whole Leaf window at a fixed height. The user can click or Tab into
the sample and use it fully; Escape returns to the parent, and Reset starts it fresh
from the template. A sample's
history is temporary, so use an ordinary Leaf page when the history must last. A page
with a live sample can't be exported (`serving-pages.md`, "Exported files").

To give the sample a page-wide setting such as `data-annotations="page"`, put it on the
template.

A thread message can carry a live sample too. It uses the layer of the
version showing the message and can load only that version's saved files, so keep its
code inline in the template. Its `data-sample-threads` can't name the thread the
message is in.

To start the sample with made-up conversations or decisions, write an inline JSON
script beside the template, in the same page or message, and name its id in
`data-sample-events`:

```html
<script id="service-history" type="application/json">
  [
    {
      "id": "service-question",
      "kind": "comment",
      "author": "user",
      "anchor": { "section": "service-note" },
      "text": "Does Sunday keep the same timetable?"
    },
    {
      "kind": "reply",
      "author": "agent",
      "parent": "service-question",
      "text": "Yes, both weekend days use this timetable."
    }
  ]
</script>
<lf-sample id="service-window" label="weekend service" window>
  <template id="service-page" data-sample data-sample-events="service-history">
    <h1>Weekend service</h1>
    <p id="service-note">The shuttle runs every hour.</p>
  </template>
</lf-sample>
```

The array holds ordinary event commands, which `page check` checks against the sample.
Give an event an `id` when a later event refers to it; Leaf fills in other ids and
timestamps. Several samples can share one script, and Reset restores it. Keep the
anchors the events name inside the template, and don't post setup events from a page
module.

To start the sample with threads from the parent instead, set `data-sample-threads` on
the template to their space-separated ids. A thread the parent's log doesn't hold yet is
skipped, and the content the threads anchor to must exist in the sample. A template uses either `data-sample-events` or `data-sample-threads`, not
both.

## Page-script controls

The sample is a sandboxed document. The sandbox keeps each page's DOM, styles,
functions and storage private.
A page module gives a live sample requests through properties and listens for events
on the element.

- Listen for the bubbling `lf-sample-ready` after each successful load, including
  Reset and reload. It carries `detail.sample`. A failed load fires the bubbling
  `lf-sample-failed` with `detail.sample` and `detail.failure`, the message explaining
  what failed. Read the read-only `sample.loadState` if your listener starts later.
  It is `idle` before loading, `loading` while starting, then `ready` or `failed`.
- Set `sample.threadTarget = {id}` to show a thread by its root event id as its marker
  would. Add `surface: "panel"` to use the sample's Leaf panel, or omit `id` with
  that surface to open the Threads list. Setting the same object again does nothing.
  Assign a new object to repeat or replace the request, and `null` to clear it.
  Each new child, including one started by Reset or a reload, shows the current target.
- Set `sample.restoreLocation` to the `AbortSignal` for a gesture temporarily
  borrowing focus from the sample. A fresh active signal asks the child to return to
  its last focused control. The child checks that its document has focus when it acts.

To start a fresh sample from a script, replace it with a new element carrying the
authored template. Clone the element's attributes and the template, leaving the rendered
controls and iframe with the old sample.

```js
const fresh = sample.cloneNode(false);
fresh.append(sample.querySelector(":scope > template[data-sample]").cloneNode(true));
sample.replaceWith(fresh);
```

These properties and events apply to live samples with a direct template. The
template selects isolated mode even when `interactive` is present.

An ordinary served Leaf page can also appear in a plain `<iframe src="…">`, with its own
lasting history, inside a page of the same origin or inside another Leaf page this
machine serves. Give the frame the page's address from `leaf page list` without its
`?t=` key, which the framing page's own address already carried. `page check --render`
shows a stand-in in a frame of another live Leaf page, which is checked on its own.

## Generated samples

A page module can render newly generated Leaf source without changing the surrounding
page. Import `mountSample` from `/runtime/widget-api.js`, connect an iframe to the
document, then pass a complete HTML document as `source`:

```js
import { mountSample } from "/runtime/widget-api.js";

const host = await mountSample(frame, { source });
await host.ready;
```

Pass `{ source, signal }` (an `AbortSignal`) to tie mounting and disposal to a lifetime.

The host gives the frame the sample's height, and holds a resize the user didn't ask
for while it would move what they are reading, so set no height on the frame. The
source uses the layer the parent's revision selects and its captured files. Leaf checks it as an ordinary
page before serving it, and its native controls use an independent, temporary event
log. The iframe has an opaque origin: it cannot read the surrounding page's DOM or
credentials. Generation happens in the parent; a sample cannot issue `Generate`.

`source` and `template` are alternatives: `{template: "authored-template-id"}` mounts a
declared template through the same API. `module-authoring.md`, "Contained examples and
scoped appearance", gives `mountSample`'s `window` option and the host it returns. Reset
starts a fresh child from the same source, and removing the iframe destroys its child.

`ready` resolves after Leaf upgrades the interface and rejects if startup fails.
It does not establish that the generated widget meets the user's request.
