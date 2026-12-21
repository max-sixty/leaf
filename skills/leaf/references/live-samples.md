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
names another Layout, such as `class="layout-workspace"`:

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
empty, and the browser's Find can't reach its text.

By default the frame grows to fit the sample's contents. A heading above a `100vh`
section keeps making the frame taller because the section already fills the frame
at each new height. The boolean `window` attribute gives the sample a fixed height
and lets its contents scroll. It also shows the whole Leaf window, including the
panel and its views.

The user can click or Tab into the sample and use it fully. Escape returns to the
parent, and Reset starts it fresh from the template. A sample's history is
temporary, so use an ordinary Leaf page when the history must last. A page
with a live sample can't be exported (`serving-pages.md`, "Exported files").

In both Firefox and Chromium, any click inside an isolated sample can let a script
in it overwrite the user's clipboard, even when the click has nothing to do with
copying. Chromium blocks the sample's Clipboard API writes, but a script can
still copy selected text with the browser's legacy copy command.

To give the sample a page-wide setting such as `data-annotations="page"`, put it on the
template.

A thread message can carry a live sample too. It uses the layer of the
revision showing the message and can load only that revision's saved files, so keep its
code inline in the template. Its `data-sample-threads` can't name the thread the
message is in. Each place that shows the message (its thread card and the panel) runs its
own temporary copy, so words typed inside the frame do not sync across copies and reset
when the message is opened again.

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
      "anchor": { "element": "service-note" },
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
functions and storage private. Configure live samples through attributes and Invoker
Commands, and listen for their lifecycle events:

- Listen for the bubbling `lf-sample-ready` after each successful load, including
  Reset and reload. It carries `detail.sample`. A failed load fires the bubbling
  `lf-sample-failed` with `detail.sample` and `detail.failure`, the message explaining
  what failed.
- Set the `thread-target` attribute on `<lf-sample>` to open a thread or the Threads
  list inside the sample on load (for example `thread-target="t1"`,
  `thread-target="panel:t1"`, or `thread-target="panel"`). A button anywhere on the page
  can trigger `<lf-sample>` declaratively with HTML Invoker Commands
  (`commandfor="sample-id" command="--show-thread"` with a `value` in the same form as
  `thread-target`, such as `value="panel:t1"`, to switch or repeat a target, or
  `command="--reset"` to start a fresh child from the template). A declared page widget can also render `<lf-sample>` with an updated
  `thread-target` attribute or component key.

These attributes, Invoker Commands and events apply to live samples with a direct template. The
template selects isolated mode even when `interactive` is present.

An ordinary served Leaf page can also appear in a plain `<iframe src="…">`, with its own
lasting history, inside a page of the same origin or inside another Leaf page this
machine serves. Give the frame the page's port from `leaf page list` on
`location.hostname`, e.g. `` `${location.protocol}//${location.hostname}:${port}/` ``,
so the child stays on the parent's cookie host when a host panel embeds the parent on
`127.0.0.1`. A framing host can switch threads without reloading the frame by updating
its fragment to `#thread=<id>` (omitting the one-shot `?t=` handover key after the first
load). A parent sharing the frame's hostname or loopback can opt into Escape notifications
by posting `{ type: "leaf-embed", kind: "hello" }` to `iframe.contentWindow` (targeting
the child origin). Once connected, the framed page posts `{ type: "leaf-embed", kind: "return" }`
to that parent when Escape reaches the document base. `page check --render` shows a
stand-in in a frame of another live Leaf page, which is checked on its own.

## Generated samples

A page module can render newly generated Leaf source without changing the surrounding
page. Import `mountSample` from `/runtime/widget-api.js`, connect an iframe to the
document, then pass a complete HTML document as `source` and an `AbortSignal` for the
sample's lifetime:

```js
import { mountSample } from "/runtime/widget-api.js";

const lifetime = new AbortController();
const host = await mountSample(frame, { source, signal: lifetime.signal });
await host.ready;
// Later, to drop the sample with its frame:
lifetime.abort();
frame.remove();
```

To style a preview from the embedding widget, call
`host.setAppearance({ attributes, properties })` as soon as the host arrives, before
awaiting `host.ready`. The two maps set attributes and CSS custom properties on the
child document's root, including after Reset. Each call replaces the previous set.
Pass `undefined` to clear it.

The host gives the frame the sample's height, and holds a resize the user didn't ask
for while it would move what they are reading, so set no height on the frame. The
source uses the layer the parent's revision selects and its captured files. Leaf checks it as an ordinary
page before serving it, and its native controls use an independent, temporary event
log. The iframe has an opaque origin: it cannot read the surrounding page's DOM or
credentials. Generation happens in the parent; a sample cannot issue `Generate`.

`source` and `template` are alternatives: `{template: "authored-template-id"}` mounts a
declared template through the same API (`extending-leaf.md` points to `widget-api.ts` for
`mountSample`'s `window` option and the host it returns). A widget's Mount mounts its
sample with `mountSampleEffect(frame, { template, window })` (or `source`) instead, as
`lf-sample` does: it takes no signal, since the Mount's scope ends the sample, and Leaf
announces the frame's first fit as `mountSample` does. Reset
starts a fresh child from the same source, and aborting the signal destroys the child;
removing the iframe alone does not, and a frame removed while it loads also keeps one of
the page's three loading slots, so later samples on the page wait.

`ready` resolves after Leaf upgrades the interface and rejects if startup fails.
It does not establish that the generated widget meets the user's request.
