# Widget state and data

Read with [module-authoring.md](module-authoring.md).

## Where a widget keeps its state

Leaf keeps every kind of state a widget has; the module writes no storage or server
code of its own. Choose by what the state is:

| State                                                                                      | Kept through                                                                                                     | Who sees it                                                                                                         | How the widget hears of a change                                                         |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| What the user makes: a choice, a move, an edit, a playground's settings before they submit | a verb under `verbs` ([package-data.md, "User state"](package-data.md#user-state)), recorded with `RecordAction` | every tab and device, and the agent; the verb's `attention` or `unsent` says whether a change asks the agent to act | Leaf sets `state` again, whether this tab, another one, Undo or a new version changed it |
| Words the user writes to send                                                              | a draft ([module-input.md, "Text entry and drafts"](module-input.md#text-entry-and-drafts))                      | every tab and device showing the page, until sent                                                                   | the draft's `watch`                                                                      |
| How the user looks at the widget in this tab: an open panel, a step, a collapsed group     | `tabStore` ("State only this tab keeps")                                                                         | this tab                                                                                                            | `tabStore` sends nothing; a native `<details>` fires `toggle`                            |
| Data the agent or a source publishes                                                       | a bound property ("Bound data and projections")                                                                  | everyone                                                                                                            | Leaf sets the property                                                                   |
| What the widget shows or derives now, for another widget to follow: a step, a selection    | an output ([package-data.md, "Widget outputs"](package-data.md#widget-outputs))                                  | the widgets on this page that name it, in this tab                                                                  | the widget sets it, and Leaf sets a reader's bound property                              |
| A text file on disk                                                                        | `SaveFile` ("Editing a bound file")                                                                              | whoever reads the file                                                                                              | `boundFile(binding).watch(callback)`                                                     |

Undo tells the first row from the third. Record a change the user would expect Undo to
take back, and that a comment on the page may be about. Keep in the tab what Undo should
leave alone, such as which panel they opened. State a module keeps in `localStorage`,
IndexedDB or memory never reaches another device or the agent, and Undo can't take it
back.

## Reading and recording state

A registry-declared widget draws its state from its `state` prop, which Leaf sets,
records a gesture with `RecordAction` and takes one back with `TakeBack`
(`module-widgets.md`). Check a verb's `available` before changing anything for it, and
its `undoable` before offering to take it back.

Only a widget written in page or message markup has a state, and only under the `id` it
had at upgrade. Elsewhere, as off Leaf (`module-authoring.md`, "A widget that also runs
off Leaf") or on an element with no `id`, Leaf sets no `state` and a `RecordAction`
records nothing, so a widget that also runs there draws its markup. A member the user
adds through a `creates` verb, such as a new option, has none either; its parent draws
it from its own state. Leaf itself draws what the declaration alone decides, such as
hiding a suggestion's `lf-old` once it is accepted (`retired-when`).

A widget reads and records only its own state. Nothing tells it when Leaf sets
another element's `state` again, so a widget that follows another reads that widget's
output and asks it for a change with an invoker command
([package-data.md, "Widgets working together"](package-data.md#widgets-working-together)).

`says`, in a `RecordAction`'s arguments, names the gesture in the widget's words,
such as `Chose “Fast”`. Leaf's acknowledgement shows it, and so does Undo in the tab
that made the gesture, so post no notice of your own for it; another tab, or this one
after a reload, names the gesture in Leaf's own words.

The user takes their latest gesture back with ⌘Z, Ctrl+Z off a Mac, or with the Undo
row in the leaf's menu.

A widget says its own drawing under way, such as a renderer loading, with a
`pending-task` event (`module-widgets.md`, "Drawing").

### State only this tab keeps

`tabStore.get(key)` and `tabStore.set(key, value)` keep a string for this page in this
tab, such as which groups the user collapsed; set `null` to remove it. A component
reads it in `options.inputs` for its first draw (`module-authoring.md`, "First paint").
The store tells nothing of a change, so the current choice stays with whatever draws
it. A choice the view draws is in the component's Model, and the `KeepInTab` Command
keeps it, taking a string to keep the choice or `null` to remove it. A choice the
browser draws, as a native disclosure's fold, stays in the browser, and Leaf keeps it
(below). `tabStore.keys()` lists the keys set, and `tabStore.read(key)` answers
`{available, value}`, which tells a key never set from a store the browser has
switched off; `tabStore.where(key)` names the browser's storage entry behind a key.

A native `<details>` a widget draws holds its own fold, and Leaf keeps that fold for the
tab where the view gives the disclosure `data-lf-open-key` as it creates it. The key is
nonempty and used by no other value in this tab's store, such as the widget's id joined
to the part the disclosure folds, and the view gives the same key whenever it draws that
fold again. Leaf reads the key once, as it first sees the disclosure. Leave the key out
where nothing makes it unique, as for a widget with no id. Page markup refuses the
attribute: it is for disclosures a widget draws.

Leaf keeps the fold of a disclosure drawn as Leaf starts its widgets or later, which is
every disclosure a widget draws, and restores it before the disclosure first paints,
whether the widget draws it in its own box in the light DOM or in its shadow root,
which Leaf watches once the widget connects (`lf-connect`). It makes no such promise
for one a page's script draws before then. Leaf skips a saved close when it would hide
focus, and keeps the open fold the disclosure then shows. On each `toggle`, after the
user's press or the widget's own fold through the node, Leaf keeps whether the
disclosure is open, and removes the key once it is back to the fold it had when Leaf
first saw it. A keyed disclosure stays unnamed: Leaf keeps no fold for a disclosure in
a `name` group. The view writes `open` only as the disclosure arrives, as an attribute
that never changes, and the Model holds no copy of the fold.

A widget that shows one member at a time (`views`, `module-authoring.md`, "First paint")
keeps the open member in the tab too, through these helpers. A member's native `hidden`
attribute is view state. Read `viewMembers(holder)` for the canonical member list,
including holders a module creates. Reading members or the opening choice changes no
DOM. As the widget first draws, open the member `openingView(holder)` returns, and show
each later member with `keepView(holder, member)`, which applies native visibility and
remembers it for reload. Passing null shows none without forgetting the last member.
During an exit animation, `keepView(holder, member, leaving)` keeps one outgoing member
visible too; call it again without that member when the animation ends. Only the
selected member is saved. Pass `null` as a second argument to get null where neither the
address nor the tab names a member, and choose then.

Show each member with `keepView` rather than by writing `hidden`, so that Leaf hears of
a switch before the member the user leaves is hidden, while the page can still say
where they were in it. Leaf shows a member too, as the browser's find, a fragment or
travel reveals it and as Back or Forward returns to it. The member gets a `beforematch`
event then (`module-scroll-and-motion.md`, "Travel and history"). In its listener the
widget shows the member with `keepView`, as it does for a press, and redraws what marks
its open member: where Leaf has already shown the member, as it has for one the page's
own tree holds, the call changes nothing. From `keepView` and those reveals Leaf keeps
two things for the widget:

- **The address**, where the widget says its members are the page's views
  (`data-lf-page-views`, `module-widgets.md`).
- **The user's place in each member**, where the members stand in the page's flow,
  because the widget declares `flow` or is the page's parts, and each member has an
  id. A member the widget shows opens where the user last read it in this tab. One
  they never read past its start leaves the page where it stands, unless the page is
  scrolled past that start, and then it opens at its start, under the headers stuck
  over it (`module-scroll-and-motion.md`, "Sticky headers"). A member something
  reveals is placed by whatever revealed it. A member of any other widget is a box in
  the page, and showing it scrolls nothing.

## Declared widget state

The view draws the whole state each time Leaf sets it, and draws the same result if
set twice. Keep nested
widgets in place rather than rebuilding the widget, and remove an optional recorded
attribute when its value returns to `null`. `state` holds every declared verb by name,
each in the shape of its `unit`:

- For a verb that keeps one state for the whole widget, it is
  `{action, value, detail}`. `action` is `null` for the
  authored state. `value` is the recorded value, or, for a verb with no record, the
  verb's name while it is in force; `null` means undecided. `detail` carries the event's
  other declared fields.
- With a per-part unit, it holds `units`, each part's `{action, value, detail}` by id.
- A position verb's `value` maps each container id to its ordered member ids, and
  `ranks` gives each member's rank. Leaf moves no member: the widget places each
  container's members in that order as it draws (`module-authoring.md`, "Retained
  nodes").

For a verb with a record, `detail` is the payload
[package-data.md, "User state"](package-data.md#user-state) gives for its record kind. A
move's `rank` comes from `rankAt` in the library's
[`rank.js`](../../../browser/runtime/lib/rank.js), which gives the key for the index
the unit was dropped at among the container's other units. That key keeps the unit's
place whichever other moves are in force. A verb with no record sends what its
`detail` schema declares.

A widget that puts an obligation on On Me can give its class, through `defineWidget`'s
`statics`, `static answerWords(value, element)`, returning short words for the answer in
the On lists, which otherwise show none. `value` is the obligation's `answer.value`, and
`element` gives the authored markup, such as option labels; read only that, not what the
module draws.

Such a widget says whether its question is answered with
`static answered(state, element)`, returning `true` or `false`. Leaf calls it after
each of the widget's actions and each undo of one, with the `state` it then sets on the
element and the authored markup, wherever the widget stands, and sends the answer with
the gesture: the obligation leaves On Me, or returns to it, as the user acts, and the
log keeps the widget's word. `lf-options` answers once a pick is made, or Done is
pressed where it takes several:

```js
defineWidget("lf-options", Options, {
  statics: {
    answered(state, group) {
      return group.hasAttribute("multiple")
        ? Boolean(state.answer?.action)
        : Boolean(state.choose?.action) && state.choose.value.length > 0;
    },
  },
});
```

A class without it is answered while the user's acts in force hold a state at the
verb `awaits.value` names: an action there that records a non-empty value, or, for a
verb with no record, any action there. Either way, `answered` reads only the user's
acts, never a value the markup holds, as lf-options' reads `action` beside its
`value`. Only the user's gestures carry the word, so a version that writes an answer into the markup
answers nothing: one that settles a question retires it (`awaits.retired`), and one
that asks a decided question again marks it `restated` (`authoring-revisions.md`).

## Bound data and projections

A widget reads a bound data source through the property its input (`inputs`) names
([package-data.md, "External or derived data"](package-data.md#external-or-derived-data)),
`"property": "value"` for most widgets. Before each update the delivery moves, Leaf
sets that property to the source's value, or `null` while there is no readable value,
including when the value doesn't fit the contract. The component names the property
in `properties` and reads it as a prop of that name, as it would read a value any host
sets:

```js
const Builds = Html.component({
  name: "Builds",
  props: Schema.Struct({ ...widgetProps, value: Schema.optional(Schema.Unknown) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => (h.props.value ? h.ul.children(/* … */) : h.p.children("No builds.")),
});

defineWidget("lf-builds", Builds, { properties: ["value"] });
```

A widget bound to a source first draws once the page has read its data, or has gone
offline without it, so until then it shows its first-paint box. Each delivery Leaf sets
is a new copy, a rerun with the same value included, so an object delivery gives the
component new props even where its fields match the last, and an equal primitive gives
none ("Marking drawn data"). Where the markup binds the
input of a widget whose body is data (`content: data`) to nothing, as with an `lf-diff`
showing its inline patch, Leaf sets the input's property once, with its first sets, to
the text of its `<pre>`. Any other unbound input is left to the widget
(`package-data.md`, "External or derived data").

An input bound to another widget's output reads through the same property, as the
value that widget holds (package-data.md, "Widget outputs"). The producer's getter
gives the current output, and it says `change` once the matching rendering has
committed, and gives `null` rather than keep stale records after a failed
replacement. The
running page doesn't check a held value against its contract, so hold only values
that fit it.

### Marking drawn data

Mark which nodes show data with plain attributes, so comments on them anchor to the
data rather than to prose. The view draws the marks, and a Mount on the node that holds
them dispatches `drawn` on the element with the value the view drew, on each change of
its args (the Mount's `changes`). Leaf stamps marks only then, so the args hold, beside
the value, the key of each row drawn, and the parent it stands in where rows move
between parents, so a draw that adds or moves a marked row, as one the component's own
messages start, reports again:

```js
import { closestAcross } from "/runtime/lib/shadow-tree.js";

const ReportDrawn = Mount.make(
  "ReportDrawn",
  { args: { value: Schema.Any, shown: Schema.Array(Schema.String) } },
  (node, _args, changes) =>
    Stream.runForEach(changes, ({ value }) =>
      Effect.sync(() => {
        const element = closestAcross(node, "lf-builds");
        element.dispatchEvent(new CustomEvent("drawn", { detail: { value } }));
      }),
    ).pipe(Effect.as(Component.noop)),
);

// In the view:
const shown = rows.map((row) => row.key);
h.ul
  .onMount(ReportDrawn({ value: h.props.value, shown }))
  .children(
    ...rows.map((row) =>
      h.li
        .key(row.key)
        .attr("data-lf-datum", row.key)
        .attr("data-lf-identity", row.id)
        .attr("data-lf-datum-label", row.label)
        .children(row.label),
    ),
  );
```

`data-lf-datum` is a key unique within the widget that Leaf doesn't interpret, and
`data-lf-datum-label` an optional name shown in thread chrome. Give `data-lf-identity`
where the same subject survives new values of the source, so a comment follows the
subject and keeps the quote the user saw; without one, a new value marks comments on
that key as outdated. `data-lf-origin-path` is an optional JSON array naming the
datum's place in the value, not where the view shows it. A mark the view stops drawing
leaves with it.

The detail holds one key, the property its input names (`value` above), with the value
drawn from it. Leaf stamps the marks with that value's source and revision, and marks
nothing until the widget says one. Name the value Leaf set, not a copy, or `null` for
words no bound value supplied, such as records the widget composed itself. A widget with
several bound inputs marks the items of one of them and names that one, since a widget's
marks carry one source. Leaf stamps the rows with the revision of the delivery whose
object `drawn` names, so the Mount compares that object as itself: a `Schema.Any` arg,
as above, does, while a Schema of the value's fields compares field by field, hears
nothing of a new delivery holding the same data, and leaves the rows marked with the
earlier one's revision, unless it compares by identity
(`Schema.overrideToEquivalence(() => (a, b) => a === b)`). Equal primitive values
share a revision. Where the words come later than the draw, as from a renderer a
Mount awaits, the marks follow the words: the Mount prepares the words, then sends a
message naming the value they show, or no value where they failed to draw; the draw that message starts writes the marks
from that value in the Model rather than from the props, the Mount puts the words in
place as it hears that draw, and `drawn` names the value. Marks on nodes
inside a nested widget belong to that widget. On a page without Leaf, nothing listens
and the marks mean nothing.

### Asynchronous reads

A read whose result the widget follows for its current inputs is an Effect UI query, as
lf-code follows the coloring of its source and language. The component names it in
`queries`, the view reads it from `h.queries`, and `update` may consult it through
`$.queries`. Its args hold every input the result is made from, such as the source and
the language, since Effect UI answers equal args from its cache. Without the language
in them, a block whose language changed would keep its old coloring. Effect UI keeps
each result beside the Model, so the Model holds no request number or copy of the
result, only what the user did. While new args load, the result keeps the previous
success with `waiting` set, so a view that would mislead by drawing it, as lf-code
would draw an old source's colors, checks `waiting` first.

A read is a Command instead where that particular read must complete as a step of an
operation on the user's own work, and `update` applies its answer to the Model as it
stands when the answer arrives. The file editor's `Read` message carries the snapshot
`ReadFile` returns ("Editing a bound file"). The editor adopts the disk text, or
merges it with the current draft against the draft's base version, and where the edits
conflict it keeps both versions for the reader to compare. The editor runs one read or
save of a file at a time. A read started before a save could otherwise return the
pre-save text after the save finishes, and the editor could take that text for a write
from elsewhere.

While a query's result is `waiting`, the view issues `HoldPresentation` from
`/runtime/effect-widget.js` on a node it draws, which holds the page's presentation from
before that draw commits until a draw removes the node:

```js
import {
  AsyncResult,
  Component,
  Effect,
  Html,
  Query,
  Schema,
} from "/vendor/effect-ui.js";
import { defineWidget, HoldPresentation } from "/runtime/effect-widget.js";

class Highlight extends Query.Service()("lf-snippet/Highlight", {
  args: { source: Schema.String },
  success: Schema.Array(Schema.String),
  error: Schema.String,
  staleTime: "1 hour",
}) {}

const Snippet = Html.component({
  name: "Snippet",
  props: Schema.Struct({ host: Schema.Any, source: Schema.String }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    lines: { query: Highlight, args: ({ props }) => ({ source: props.source }) },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const lines = h.queries.lines;
    const pre = lines.waiting
      ? h.pre.onMount(HoldPresentation({ host: h.props.host }))
      : h.pre;
    const shown = AsyncResult.isSuccess(lines) ? lines.value : [h.props.source];
    return pre.children(...shown.map((line) => h.span.children(line)));
  },
});

const highlighted = Highlight.toLayer(({ source }) =>
  Effect.tryPromise({ try: () => highlight(source), catch: () => "unhighlighted" }),
);
defineWidget("lf-snippet", Component.provide(Snippet, highlighted), {
  inputs: (element) => ({
    host: element,
    source: element.getAttribute("source") ?? "",
  }),
});
```

Words that carry data marks name the delivery whose words are on screen ("Marking drawn
data"), which a success kept while newer args load can't name, so they take that
section's form, which keeps the earlier words, and the reader's place, until the new
ones are ready.

### Time readings

To say how long ago a server timestamp was, a view draws Leaf's `lf-age` element, as
a page's markup does: `h.el("lf-age").attr("datetime", ts)`. It needs no import, in a
shadow tree too. It words the age as the page does everywhere, "just now", then "2m
ago", "2h ago", "2d ago", and keeps it current. Pointing at it says when, in the
reader's zone and as their browser writes a date: "Sat, Aug 15, 2026, 2:02 PM PT".

`clockValue((now) => …)` states any other condition on the time, such as whether a
timestamp is older than a limit or which day a date falls in. It is a page reading
(`module-reading.md`, "Page readings"). `now` is the server's time in milliseconds,
the clock an age reads, so the answer never disagrees with an age beside it; keep no
clock of your own. Return the answer rather than the time, as in
`clockValue((now) => now - Date.parse(collected) > STALE_MS)`: the render that read it
runs again only when that answer changes.

## Requests to the page's server

A component reads and writes a bound file, reads through an authenticated connection
and asks the host's model by issuing `ReadFile`, `SaveFile`, `FetchFromConnection` and
`Generate`, as it issues any Command. Each sends once and never retries, since a request
may already have had its effect. It succeeds with the server's answer, and fails with an
`Error` whose `message` says why in words the widget can show, as on a captured
document, where none of them is available. A component maps both into its own messages:

```js
import { Command } from "/vendor/effect-ui.js";
import { Generate } from "/runtime/widget-services.js";

update: {
  Asked: ($, { story }) =>
    $.run(
      Generate.make({ input: story, schema: HEADLINE }).pipe(
        Command.match({
          onSuccess: ({ value }) => Message.Headlined({ headline: value.headline }),
          onFailure: (error) => Message.Failed({ reason: error.message }),
        }),
      ),
    ),
},
```

### Editing a bound file

`ReadFile` with `{binding}` reads a file the agent granted this page with
`leaf file bind`, and succeeds with `{label, text, revision}`, with `text` in LF line
endings. `SaveFile` with `{binding, revision, text}` writes only if the file is still at
`revision`, and succeeds with the saved `{label, text, revision}`. Where the server
refuses the save, which then wrote nothing, it succeeds with `{refused, current}`
instead: `refused` is the server's reason, and `current` the newer file where the file
was no longer at `revision`, else `null`. It fails where the page isn't `writable`, and
where the server gave no refusal, as when the request went unanswered, a proxy answered
in the server's place or the server failed after writing; then the save may have
reached the file.

`boundFile(binding)` reads what the page knows of the file, for a component's
`inputs`. `label` is the file's path below the deepest folder holding every file the
page binds, or `null` until the page's state names it. `watch(callback)` calls back
whenever the file may have changed on disk or its label changed, the widget's own save
included, so read it again then. `beside(path)` gives the address the page's own server
answers a file at by its path from the bound file's folder, such as a picture a README
names, `../` included, or `null` where the page isn't `writable`. The path can name any
file the user can read outside Leaf's state, so on a page that binds a file, any code
the page runs, its packages' and any it loads from another server included, can read
the user's files and send them anywhere. `writable` is false in captured documents and
exports.

Editing the file records nothing in the page's log and takes no part in its Undo. The
`file-editor` package's `lf-file-editor` is one widget built on these. Text that should
travel with the page belongs in the page's markup, such as a code listing, rather than
in a bound file. A widget that only shows the file binds it as a source by its
binding's id instead ([package-data.md, "External or derived
data"](package-data.md#external-or-derived-data)).

### Authenticated HTTP connections

An agent can write an integration as page-owned JavaScript, using a named host
connection for credentials. The trusted CLI grants a single HTTPS origin:

```sh
leaf connection bind PAGE source https://api.example.com --credential-env EXAMPLE_TOKEN
```

The variable must be in the binding command's environment. Leaf captures its value
in private host storage, outside page files and exports, so restarting a page
server keeps the grant usable. The default credential header is
`Authorization: Bearer <value>`; `--header` and `--prefix` configure other
header-based APIs. Binding grants the entire origin, so choose a credential with
only the access this page should have. A connection is available to every widget
on that page.

`FetchFromConnection` with `{connection, path}`, as `{connection: "source", path:
"/items?page=2"}`, reads `path` through the connection `connection` names, and succeeds
with `{status, headers, body}` with a text body. Only relative paths beginning with one `/` are accepted. Leaf sends GET with the
configured header, refuses redirects, limits responses to 1 MiB and uses a 15-second
socket inactivity timeout. Transport and grant refusals fail the Command; upstream
HTTP errors succeed with their status and body. The response exposes content type,
pagination/cache and rate-limit headers, not credentials or cookies.

Each grant allows 200 requests by default (`--max-requests` sets its budget).
Leaf reserves a request before sending it, including failed requests; rebinding
explicitly resets the budget. `leaf connection unbind PAGE source` revokes access.
Connections work only on live pages, not captures, exports or live samples.

Keep endpoint paths, pagination, parsing and application policy in the page or a
package. Fetching changes neither page state nor stored data. Publish browser
derivations through widget outputs; use the typed data source workflow when the
result needs to be stored for the page's other readers.

### LLM generation

`Generate` with `{input, schema, instructions}` asks the host's model for a structured
response. `input` and optional `instructions` are strings; `schema` is the required
JSON Schema for the response, within the selected model's structured-output subset.
For portable requests, use an object root, mark every property required,
and set `additionalProperties: false` on each object. Represent optional values with
nullable types. Leaf checks schema validity locally; the harness reports unsupported
schema features as generation errors.

It succeeds with `{value, model, usage, durationMs}`: `value` is parsed JSON matching
the schema, `model` identifies the host-selected model, `usage` is
`{inputTokens, outputTokens}` (counts may be `null` when unavailable), and
`durationMs` measures the generation's elapsed time. The underlying harness may
retry network failures. Requests are limited to 64 KiB of input, instructions and
schema combined.

Generation is available only on live pages, not captured documents, exports or live
samples. It collects no external data and writes no page data or events: the caller
supplies the context and decides how to use the returned value.

To render generated Leaf source as an isolated working preview, use
`mountSample(frame, {source})` from `/runtime/widget-api.js`. The [generated sample
workflow](live-samples.md#generated-samples) covers readiness, sizing and disposal.

The page must have an active Codex, Claude Code or Pi claim, and a Claude Code claimant's
session must be running, since Leaf's plugin in it makes the call. The host reuses that
harness's existing login and selects its model: Luna for Codex, Haiku for Claude, and the
model the user configured for Pi. Neither Claude Code's call nor Pi has a
structured-output mode, so each is given the schema and its answer is validated against
it; an answer that doesn't match fails the Command.
Credentials stay on the host; a widget cannot choose the model or supply tools. Leaf does not yet enforce a
spending allowance: repeated calls can continue to incur charges. Usage is returned
per call, not retained as a billing ledger. Independent generation calls run
concurrently, while ordinary page interactions remain available.
