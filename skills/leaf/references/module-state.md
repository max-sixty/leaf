# Widget state and data

Read with [module-authoring.md](module-authoring.md).

## Where a widget keeps its state

Leaf manages every kind of persistent or shared widget state—never build custom storage
(`localStorage`, IndexedDB, module globals) or server endpoints:

| State                                                         | Kept through                                                                                       | Visible to                                                              | How the widget updates                                  |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------- |
| User choices, moves, edits, pre-submit playground settings    | `verbs` ([package-data.md, "User state"](package-data.md#user-state)), recorded via `RecordAction` | All tabs/devices and agent (`attention`/`unsent` controls notification) | Leaf updates `state` (local, remote, Undo, or revision) |
| Unsent composed text                                          | Draft ([module-input.md, "Text entry and drafts"](module-input.md#text-entry-and-drafts))          | All tabs/devices until sent                                             | Draft `watch`                                           |
| Tab-local UI state (open panel, active step, collapsed group) | A `kept` member ("State only this tab keeps")                                                      | This tab only                                                           | Model (or native `<details>` `toggle`)                  |
| External or derived data from agent/source                    | Bound property ("Bound data and projections")                                                      | Everyone                                                                | Leaf sets the property                                  |
| Derived state for sibling widgets (selection, active step)    | Output ([package-data.md, "Widget outputs"](package-data.md#widget-outputs))                       | Bound widgets on this page in this tab                                  | Producer emits `change`; Leaf sets consumer property    |
| Bound file on disk                                            | `SaveFile` ("Editing a bound file")                                                                | Readers of the file                                                     | `boundFile(readAtom, binding).watch(callback)`          |

Use Undo as the boundary: record anything the user expects Undo to reverse or a comment to
reference; keep UI view preferences in tab state.

## Reading and recording state

Draw from the `state` prop Leaf supplies, record gestures with `RecordAction`, and undo
with `TakeBack` (`module-widgets.md`). Check `available` before acting and `undoable`
before offering Undo.

Only elements authored in page or message markup with an `id` at upgrade receive `state`
and record actions. Off Leaf (`module-authoring.md`, "A widget that also runs off Leaf"),
on id-less elements, or on `creates`-added children (drawn by their parent), `state` is
unset and `RecordAction` is a no-op. Leaf itself applies declaration-only effects such as
hiding `retired-when` elements.

A widget reads and records only its own state; to coordinate with another widget, bind its
output and send invoker commands
([package-data.md, "Widgets working together"](package-data.md#widgets-working-together)).

Pass `says` to `RecordAction` (e.g. `Chose “Fast”`) for the local acknowledgement and Undo
label—don't post a duplicate notice (other tabs and reloads use Leaf's default wording).
Users undo with ⌘Z / Ctrl+Z or the Leaf menu. Signal async widget rendering with
`pending-task` (`module-widgets.md`, "Drawing").

### State only this tab keeps

- **Kept members (`kept: true`)**: mark a member in `options.members` `kept`
  (`module-widgets.md`, "Members") and Leaf keeps the JSON value the component reports
  for it, per widget `id` in this tab, whenever it reports another value. A report of
  `undefined` keeps what the tab holds, for a value saved only in some states, such as a
  clock kept as it comes to rest. A record is kept an entry to a key, so a change to
  one entry, such as one file's draft, writes that entry alone. The next root reads what
  the tab held as its `kept` prop, by member name, to seed `init` (`module-authoring.md`,
  "First paint"); each value arrives as `unknown`, so check it before use. What a root
  starts with is never written, and id-less elements store nothing. A kept value that
  reads a prop is kept when the prop moves it, so for a choice only the user makes,
  read the Model alone and give `undefined` until they choose.
- **Native disclosures (`data-lf-open-key`)**: put a stable non-empty `data-lf-open-key` on
  a widget-drawn `<details>` (refused in page markup; unnamed only—not in a `name` group)
  so Leaf persists its fold per widget `id` in light or shadow DOM (for disclosures drawn
  once widgets start, not earlier page scripts) and restores it before first paint
  (skipping a saved close that would hide focus, and clearing storage when returned to its
  initial fold). Read only once when first seen; set initial `open` statically and keep no
  copy in Model.
- **Single-active-member views (`views`, `module-authoring.md`, "First paint")**:
  Call `viewsOf(holder)` from `/runtime/effect-widget.js` to obtain a holder-scoped view
  handle:
  - `views.members` is a live getter returning the current direct, registry-matched
    authored children without touching DOM (read it in `inputs`, which `defineWidget`
    re-runs when child elements change on a revision, rather than caching a snapshot).
  - `views.opening(fallback?)` returns the member the fragment or the tab's saved view
    names (the fragment first, the tab first on a reload), else `fallback` (first member
    by default; pass `null` to get `null` when neither fragment nor tab names one).
  - `views.show(member, leaving?)` commits synchronously (showing `member`, or hiding all
    when `null` without forgetting the last member, and saving it for reload) and returns
    an idempotent cleanup finishing that exit only. Pass `leaving` to keep an outgoing
    member visible during an exit animation, then call the returned cleanup once the
    animation finishes (a no-op if a reveal or another switch intervened).
  - `views.reveals` is an Effect `Stream` emitting the owning direct member after Leaf's
    authoritative capture listener accepts an external reveal (Find, fragment, travel, or
    Back/Forward), discarding reveals superseded before they are handled. Map this stream
    in a Mount to update active indicators without writing a `beforematch` listener
    yourself; Leaf has already switched the view, so do not call `views.show(member)` from
    a reveal handler.

  Always switch views through `views.show` rather than toggling `hidden` directly so Leaf
  records reading position before hiding. Leaf then maintains:
  - **The URL fragment**, when the holder is `data-lf-page-views` (`module-widgets.md`).
  - **Per-member scroll position**, when the holder declares `flow` or is the page's parts
    and members have ids (restoring where the user last read, or the member's top under
    sticky headers if scrolled past it; programmatic reveals keep the revealer's position;
    non-flow views never scroll).

## Declared widget state

Draw the complete `state` idempotently on every set: keep nested widgets in place and
remove optional recorded attributes when values return to `null`. Each verb entry in
`state` has the shape of its `unit`:

- **Whole-widget verb**: `{action, value, detail}` (`action: null` for authored state;
  `value` is the recorded value, the verb name for active recordless verbs, or `null` when
  undecided; `detail` carries the event's other declared fields).
- **Per-part verb**: `{units: {[id]: {action, value, detail}}}`.
- **Position verb**: `value` maps each container id to ordered member ids, and `ranks` maps
  member ids to rank strings. Place members in that order on draw
  (`module-authoring.md`, "Retained nodes") and compute drop ranks with `rankAt` from
  `/runtime/lib/rank.js`.

For recorded verbs, `detail` matches the record kind payload
([package-data.md, "User state"](package-data.md#user-state)); recordless verbs carry their
declared `detail` schema.

Widgets with `awaits` can define two statics in `defineWidget`'s `options.statics`. Leaf
calls each with the widget's authored markup and its `state` in the page's reading at
the time of the call. A static reads only these, never drawn DOM or the element's
`state` property, which can trail that reading.

- `static answerWords(value, element, state)`: returns short text for the On lists from
  `answer.value`, such as the names of the options it picks.
- `static answered(state, element)`: returns boolean completion, called by Leaf after each
  action or undo and logged with the gesture so On Me updates immediately:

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

Without `answered`, Leaf considers the obligation answered while `awaits.value` has a user
action in force with a non-empty recorded value (or any action for recordless verbs).
Always inspect user actions (e.g. `action`), never authored defaults—revisions settle
questions by stopping `awaits.when` matching and reopen them with `restated` (`authoring-revisions.md`).

## Bound data and projections

Declare bound input property names in `options.properties` (commonly `["value"]`;
[package-data.md, "External or derived data"](package-data.md#external-or-derived-data))
and read them from props (`null` when missing or invalid):

```js
const Builds = Html.component({
  name: "Builds",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(Schema.Unknown),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => (h.props.value ? h.ul.children(/* … */) : h.p.children("No builds.")),
});

defineWidget("lf-builds", Builds, { properties: ["value"] });
```

Source-bound widgets hold their first-paint box until data arrives (or the page goes
offline). Each delivery clones object values so repeated deliveries with equal fields still
trigger new props; equal primitives do not ("Marking drawn data"). On `content: "data"`
widgets with an unbound `value` input, Leaf sets `value` once to the inline `<pre>` text;
other unbound inputs stay untouched.

Widget-output inputs (`package-data.md`, "Widget outputs") arrive on the same property.
Producers must return `null` rather than stale data on failed replacement and emit valid
contract values (live pages don't validate outputs).

### Marking drawn data

Mark data-backed nodes with attributes so comments anchor to data rather than prose, and
dispatch `drawn` from a Mount on every change to its `args` (including `value`, drawn row
keys, and parent keys when rows move across parents):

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
    rows.map((row) =>
      h.li
        .key(row.key)
        .attr("data-lf-datum", row.key)
        .attr("data-lf-identity", row.id)
        .attr("data-lf-datum-label", row.label)
        .children(row.label),
    ),
  );
```

- `data-lf-datum`: opaque key unique within the widget.
- `data-lf-identity`: stable subject id across source updates so comments keep their quote
  (without it, new deliveries mark comments outdated).
- `data-lf-datum-label`: optional display label in thread chrome.
- `data-lf-passage`: on an element inside a datum that holds no datum of its own, makes
  it a comment target of its own, as a rendered document's paragraph or table is:
  pointing at it names its words in the datum, as selecting them would. The innermost
  marked element holds the pointer, and one without words leaves it on the datum.
- `data-lf-origin-path`: optional JSON array locating the datum inside the source value.

`drawn`'s `detail` carries one entry (`{[inputProperty]: value}`), passing the exact object
Leaf set (never a copy), or `null` for widget-composed records. A widget marks items from
at most one bound input. Use `Schema.Any` or
`Schema.overrideToEquivalence(Equivalence.strictEqual)` for `value` in the Mount schema so
re-deliveries with identical fields still re-stamp the new revision (equal primitives share
a revision). For async-rendered words, stage the prepared value in Model so marks and
`drawn` emit only when the new words are in place. Nested widgets own their own marks; off
Leaf, marks are ignored.

### Asynchronous reads

Use Effect UI `queries` (`h.queries`) for async reads derived from current inputs (pass all
inputs in `args` for caching; don't copy results into Model). Check `waiting` when showing
stale success data would mislead. Use a Command instead for user-initiated operations (like
`ReadFile`).

Hold page presentation while a query loads by returning `HoldPresentation()` (pass a key
for multiple concurrent holds, or `HoldPresentation(undefined, {until: "arrived"})` — or
`HoldPresentation(key, {until: "arrived"})` — to hold deferred page arrival without
blocking presentation) in `subscriptions`:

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
  staleTime: "1 hour",
}) {}

const Snippet = Html.component({
  name: "Snippet",
  props: Schema.Struct({ source: Schema.String }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    lines: {
      query: Highlight,
      args: ({ props }) => ({ source: props.source }),
    },
  },
}).make({
  init: () => ({}),
  update: {},
  subscriptions: ({ queries }) => [queries.lines.waiting && HoldPresentation()],
  view: (h) => {
    const lines = h.queries.lines;
    const shown =
      AsyncResult.isSuccess(lines) && !lines.waiting ? lines.value : [h.props.source];
    return h.pre.children(shown.map((line) => h.span.children(line)));
  },
});

const highlighted = Highlight.toLayer(({ source }) =>
  Effect.promise(() => highlight(source)),
);
defineWidget("lf-snippet", Component.provide(Snippet, highlighted), {
  inputs: (element) => ({ source: element.getAttribute("source") ?? "" }),
});
```

Data-marked async words follow "Marking drawn data" instead so old words stay paired with
their delivery until the new ones commit.

### Time readings

Render relative server timestamps with `<lf-age datetime="…">` (no import needed, works in
shadow trees; updates live and shows local full timestamp on hover).

For any other time check (staleness, day boundaries), read the shared `Clock` Atom
from `/runtime/effect-widget.js` (`Clock.atom` is calibrated server epoch milliseconds,
sampling local time with no background timer off Leaf). Derive displayed labels or
predicates through a `UiAtom.family` or `Atom.make` in the component's `reads` rather
than subscribing the component directly to raw milliseconds, so it redraws only when
the displayed answer changes.

## Requests to the page's server

Issue `ReadFile`, `SaveFile`, `FetchFromConnection`, and `Generate` from
`/runtime/effect-widget.js` as Commands in `update`. Each sends once without retrying,
failing with a user-displayable `Error.message` (e.g. on captures/exports):

```js
import { Command } from "/vendor/effect-ui.js";
import { Generate } from "/runtime/effect-widget.js";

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

- `ReadFile` (`{binding}`): reads a `leaf file bind` target, returning
  `{label, text, revision}` (`text` normalized to LF).
- `SaveFile` (`{binding, revision, text}`): writes only if `revision` matches, returning
  saved `{label, text, revision}`, or `{refused, current}` (`current` is the newer file on
  conflict, else `null`) when the server refuses without writing. Fails when not `writable`
  or on transport/post-write errors (where the write may have landed).
- `boundFile(get, binding)` (for `options.inputs`): exposes `label` (path relative to the
  common ancestor of all bound files, or `null`), `watch(callback)` (fires on disk/label
  changes including own saves), `beside(path)` (URL for files relative to the bound file's
  directory including `../`, or `null` if not `writable`), and `writable` (`false` in
  captures/exports). **Security**: because `beside` can read any user-readable file outside
  Leaf's state, any code on a file-bound page—including packages and external scripts—can
  read and exfiltrate user files.

File edits bypass the event log and Undo (`lf-file-editor` is the worked example). Static
listings belong in page markup; read-only file viewers should bind the file as a data
source by its binding id
([package-data.md, "External or derived data"](package-data.md#external-or-derived-data)).

### Authenticated HTTP connections

Grant a page-wide HTTPS origin from the CLI (credentials stay in private host storage
outside page files/exports and survive restarts):

```sh
leaf connection bind PAGE source https://api.example.com --credential-env EXAMPLE_TOKEN
```

Defaults to `Authorization: Bearer <value>` (`--header` and `--prefix` customize it) and a
200-request budget (`--max-requests`; reserved before sending including failures; rebinding
resets it; `leaf connection unbind PAGE source` revokes it). Scope credentials minimally.

`FetchFromConnection` (`{connection, path}`) sends GET to a single-leading-`/` relative
path, returning `{status, headers, body}` (text). Refuses redirects; 1 MiB response cap;
15 s socket inactivity timeout; exposes content-type, pagination/cache, and rate-limit
headers only (no credentials/cookies). Transport/grant failures fail the Command; upstream
HTTP errors succeed with their status/body. Live pages only—not captures, exports, or live
samples. Fetching mutates no page state; publish derivations via outputs or `leaf data set`.

### LLM generation

`Generate` (`{input, schema, instructions?}`) requests structured JSON matching `schema`
from the host's active harness claim (Codex: Luna; Claude Code: Haiku; Antigravity:
Hydrogen; Pi: the session's active model). Claude Code and Pi require a running claimant
session. For portable schemas,
use an object root, mark all properties `required`, set `additionalProperties: false`, and
use nullable types for optional fields (Leaf checks schema validity locally; the harness
reports unsupported features, and Claude Code/Pi validate output against the schema and
fail on mismatch). Combined `input` + `instructions` + `schema` cap is 64 KiB.

Succeeds with `{value, model, usage: {inputTokens, outputTokens}, durationMs}` (token
counts may be `null`; harness may retry network errors). Live pages only; collects no
external data and writes no page data or events; independent calls run concurrently without
blocking UI; no spending cap or billing ledger is enforced; callers cannot pick models or
pass tools. Render generated Leaf HTML in an isolated preview with
`mountSample(frame, {source})` ([generated samples](live-samples.md#generated-samples)).
