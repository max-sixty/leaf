# Live samples

A sample shows working widgets, or a whole Leaf page, inside a page or a thread message.
Choose by what the user should be able to do:

| The user                                                                   | Write                                                       |
| -------------------------------------------------------------------------- | ----------------------------------------------------------- |
| only looks at some widgets                                                 | `<lf-sample>`: Leaf's widgets inside take no input          |
| uses some widgets, which record on this page's log but aren't in Questions | `<lf-sample interactive>`                                   |
| uses a whole Leaf page, comments included, that they can reset             | `<lf-sample>` whose only child is a `template[data-sample]` |
| uses a page of a fixed height that scrolls inside its frame                | the same with `window`                                      |

What the user does in a whole-page sample never reaches this page's log or Questions, and
is gone on Reset, reload or a restart of the page's server. It has a comment bar of its
own at its foot, which is the simplest way to write there. This page's bar looks the
same, so tell the user that a comment outside the sample is a real one, and that nobody
answers inside.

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
      "title": "Sunday timetable",
      "text": "Yes, both weekend days use this timetable."
    }
  ]
</script>
<lf-sample id="service" label="weekend service">
  <template id="service-page" data-sample data-sample-events="service-history">
    <h1>Weekend service</h1>
    <p id="service-note">The shuttle runs every hour.</p>
  </template>
</lf-sample>
<button commandfor="service" command="--show-thread" value="service-question">
  Show the Sunday question
</button>
<button commandfor="service" command="--reset">Start over</button>
```

- **The template holds the sample page's content and `<style>`, and nothing outside it
  is drawn in the frame.** Leaf drops anything beside the template inside `<lf-sample>`,
  without a finding, so instructions and your own controls go outside the sample. What
  names a part of the sample, such as a row's heading, goes in the template beside that
  part.
- **Page-wide settings go on the template**: `class="layout-workspace"` for a Layout
  other than the column, or `data-annotations="page"`. On `<lf-sample>` they do nothing.
- **Keep the sample in view with what you tell the user to do in it.** With `window`
  it is three quarters of the window tall, up to 48rem. Put the steps beside it, and
  make the sample sticky where they are taller than it is. Its own Reset is a small
  icon, so give the user a button too.
- **A sample without `window` grows to fit its contents**, so a `100vh` part inside it
  makes the frame grow without end. Give such a page `window`.
- **A script in the template** can't use `localStorage` or cookies, which throw there.
  After any click in the sample it can overwrite the user's clipboard, so run no code
  there that you wouldn't run on the page.
- **A frame stays empty until the user nears it** or opens the tab or disclosure
  around it, and the browser's Find can't reach its text until then.
- **A page with a live sample can't be exported** to one file.

## Starting conversations and decisions

`data-sample-events` names a JSON script beside the sample, as above. It holds the
events the sample's log starts with, and Reset returns to them. Give an event an `id`
where a later event or a button names it; Leaf fills in the rest. A thread is headed
"Untitled" until it has a title, which an agent's reply can carry as above, or an event
of its own gives:
`{ "kind": "thread_title", "author": "agent", "agent": "Agent", "session": "sample", "thread": "service-question", "title": "…" }`.
To put a comment on a few words, add them to the `anchor` as `"quote"`. Several samples
can share a script.

To start with threads from this page instead, set `data-sample-threads` on the template
to their ids, separated by spaces. The passages they stand on must be in the template
too. Leaf skips an id it doesn't know without a finding, so check that each thread
shows.

## Page-script controls

A page script can't reach into the frame. It works a sample from outside:

- **`--show-thread` and `--reset`** are the commands a button sends, as above. A
  `--show-thread` value is a thread's id, `panel:<id>` for the thread in the panel, or
  `panel` for the list. A command misspelled after its `--`, or a `value` naming no
  thread, does nothing and gives no finding. Once a button has shown a thread, a Reset
  opens that thread again. To reset to a page with
  none open, first press a hidden button that sends `--show-thread` with an empty
  `value`, from a script.
- **`thread-target`** on `<lf-sample>` takes the same values and opens that thread each
  time the sample loads.
- **`lf-sample-ready`** bubbles from the sample after each load, Reset included, and
  **`lf-sample-failed`** where one fails. A sample in view as the page opens can send
  its first `lf-sample-ready` before page scripts run. Both carry `detail.sample`, and a failure its reason in
  `detail.failure`.

## In a thread message

A message can hold a sample, with its events script beside it. The sample loads only
files the current revision saved, so keep its code in the template. The thread card and
the panel each run a copy of their own, and words typed in either are gone when the
message is opened again.

## A served page in a frame

To show another page with its own lasting history, put it in a plain `<iframe>`. Build
its address from the port and path in its `leaf page list` `url`, without the key
(`?t=…`), and this page's own host name, so that the user's browser may open it:
`` `${location.protocol}//${location.hostname}:${port}${path}` ``. Changing the address's
fragment to `#thread=<id>` opens a thread without a reload. To hear when the user
presses Escape to leave the frame, greet it after each of its loads, at its own origin.
It then sends this window a `message` whose data is
`{ type: "leaf-embed", kind: "return" }` on each such Escape:

```js
frame.addEventListener("load", () => {
  const hello = { type: "leaf-embed", kind: "hello" };
  frame.contentWindow.postMessage(hello, new URL(frame.src).origin);
});
```

## Generated samples

A page module can show Leaf source made while the page runs:

```js
import { mountSample } from "/runtime/widget-api.js";

const source = `<!doctype html><html lang="en">…</html>`; // the page to show
const frame = document.createElement("iframe");
document.querySelector("#preview").append(frame);
const lifetime = new AbortController();
const host = await mountSample(frame, { source, signal: lifetime.signal });
await host.ready;
// Later, to drop the sample with its frame:
lifetime.abort();
frame.remove();
```

- `source` is a complete HTML document. Leaf checks it as it checks a page, and `ready`
  rejects with what it found. `{ template: "authored-template-id" }` mounts a template
  instead.
- The frame must be in the document before the call, or `ready` never settles.
- Abort the signal to end a sample. Removing the frame alone leaves the sample running,
  and three removed while they load hold up every later sample.
- Leaf sets the frame's height. With `window: true`, set it yourself.
- `host.reset()` starts the sample again.
  `host.setAppearance({ attributes, properties })` sets attributes and custom properties
  on the sample's root, through a Reset too. Each call replaces the last. Call it before
  awaiting `ready` so that the sample first draws with them.
- In a widget, use `mountSampleEffect(frame, { source, window })` in a Mount. It takes
  no signal, since the sample ends with the Mount.
