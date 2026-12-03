# A widget's module

Read with [module-authoring.md](module-authoring.md).

A widget is its declaration ([packages.md, "A widget"](packages.md#a-widget)) plus an
Effect UI component defined with `defineWidget(tag, component, options)` if it draws
anything. A CSS-only widget needs no module: its declaration states its facts and its
package's stylesheet sets its look.

The header of [`/runtime/effect-widget.js`](../../../browser/runtime/effect-widget.js)
documents `defineWidget`, and its "Services" documents Leaf's Command services and
shared read-only `UiAtom`s, which it also exports. Leaf drives a widget from
outside:

- **Props and shared Atoms in**: Leaf sets `state` (from `widgetProps`) and bound
  `options.properties`, `options.inputs(element, { get, reread, signal })` reads
  attributes, authored children, and Leaf's readings into props, each reading through
  `get` (`module-reading.md`), and shared read-only
  Effect UI Atoms from `effect-widget.js` (such as `PageSearch` and `Clock`) are listed
  in the component's `reads` directly or composed into a derived `UiAtom.family`.
- **Pure component**: `init`, `update`, and `view` read only props, Model, messages, and
  query results—never a DOM node, renderer, or cache. Props hold data: `options.inputs`
  reads words, ids and places off the element and its authored children, and returns no
  node but the element itself, which stays the same node and so compares at once. A
  Command or Mount that works on the element or its authored children finds the
  element from a node its view drew ("Effect lifetimes"). Work that consults a renderer
  or cache runs in the effect whose lifetime fits it ("Effect lifetimes"): a query or keyed
  Subscription for a result that follows the current props or Model, as lf-diff
  renders the line ranges its Model expands, a Mount for work tied to a node, and a
  Command, whose result message carries its output, for work done once.
- **Commands out**: issue Leaf's Command services (`RecordAction`,
  `TakeBack`, etc.) from `update`. Where no Leaf service covers an action, write a
  `Command.make` taking data, so Stories still observe the effect. A Command that acts
  on nodes looks up a node its view drew with `Renderer.Refs` (given an `Html.ref`),
  which waits for the draw to commit, and finds the element from it as a Mount does.
- **Where state lives**: the Model holds transient interaction state (such as a drag
  under way) and closes when the element leaves the page. Durable user choices go through
  `RecordAction`, and per-tab view preferences (such as a collapsed group or step) are
  `kept` members ("Members")
  ([module-state.md, "Where a widget keeps its state"](module-state.md#where-a-widget-keeps-its-state)).

`/vendor/effect-ui.js` exports the modules listed in
[`build/entries/effect-ui/entry.mjs`](../../../build/entries/effect-ui/entry.mjs).

## Starting from the starter widget

`leaf package init PACKAGE --widget TAG` generates the canonical worked example of a
recorded choice ([packages.md, "Package reach"](packages.md#package-reach),
`starter_widget_module` in `src/leaf/pages/packages.py`): a `defineWidget` component
using `widgetProps`, `RecordAction`, and `pressAttributes` (with role `"answer"`), paired with its
`registry.json` declaration and `defaults.css` box reservation. The view draws in a
`data-lf-gen="1"` box before the authored children, which stay where the author put them.

To extend that starter for a decision that waits on On Me and offers commentable parts:

- Add `"awaits": { "value": "choose" }` to the declaration and wrap the widget in an
  `lf-group` whose `label` asks the question.
- Add `"visual": { "prefixes": ["choice:"] }` to the declaration and
  ``.attr("data-lf-part", `choice:${value}`)`` on each button so users can comment on
  individual choices.
- Pass `says` to `RecordAction.make({ verb, detail, says })` for custom Undo wording.

Among the bundled widgets, `lf-tally` in `packages/default` shows a short widget reading
page state via `options.inputs`, and `lf-options` shows decorating authored children from
a shadow root.

## Props, state, and recording

- **`state`.** Leaf sets `state` once the tag is defined and on every state change (from
  this tab, another tab, Undo, or a new version); `widgetProps` declares it. It is
  immutable and holds each declared verb in its state shape (`module-state.md`,
  "Declared widget state"); each verb's entry also holds:
  - `available`: whether the user may act now (always `false` inside an exhibit);
  - `unavailable`: a phrase explaining why not (such as `no agent or server is available`),
    or `null`;
  - `undoable`: whether `TakeBack` can undo the action in force (for a per-part verb,
    `undoable` lives on each entry of `units` instead).

  Draw the complete state; Leaf may set an equal state twice. Off Leaf, `state` stays
  `undefined`.

- **Bound inputs.** List bound input names in `options.properties`. Leaf sets each as a
  prop (`module-state.md`, "Bound data and projections") without re-running
  `options.inputs`, so read bound values from props and pass them to any Mount that
  tracks deliveries; report drawn data with `drawn`. Leaf sets neither `state` nor bound
  properties until both have arrived. An unbound `<pre>` data body stays in place among
  the authored children.
- **Recording and undoing (`RecordAction`, `TakeBack`).** Issue
  `RecordAction` with `{verb, detail, says?, attempt?}` or `{verb, detail, says?, draft}`
  (never both `attempt` and `draft`) to record a gesture
  (`module-state.md`, "Reading and recording state"). Keep verb-specific fields inside
  `detail` (for a verb with `record`, the record kind's payload from `package-data.md`,
  "User state"; otherwise the `detail` schema's fields) so none collide with Leaf's
  `verb`, `says`, `attempt`, or `draft`. Leaf updates `state` synchronously before the
  Command completes, so a component drawing from `state` pipes the Command to
  `Command.asNoop`. Pass `draft` (the draft key in `records/draft-delivery.js`) to record
  a draft's words under its own attempt (`lf-draft` is the worked example), and `TakeBack`
  with `{verb}` (or `{verb, unit}` for a per-part verb) while `undoable` is true.
  [`effect-widget.js`](../../../browser/runtime/effect-widget.js), "Services", documents their
  `admitted`, `refused`, and `unrecorded` results.
- **`record.property`.** A widget that holds a string value in a property records without
  `RecordAction`. Declare `{ "attr": "value", "property": "value" }` (plus `"event"` if
  not `change`) on the verb's `record`, and expose the property as a member ("Members")
  whose `set` returns the message updating it. Leaf writes the
  recorded string (or `""` when unset) to the property, records `{value}` when the
  component emits the event, ignores events fired during its own set or with no value
  change, and restores the recorded value when unavailable or refused. Leaf does not
  disable the element, so check the verb's `available` in `state` if you want to prevent transient
  edits. Undo uses Leaf's own wording (`module-state.md`, "Reading and recording state").
  The tag may also declare the property as an output (`package-data.md`, "Widget outputs").
- **A third-party component.** Keep a third-party component on its own tag (so its styles
  and children match) and render it inside `view` via `Html.customElement`, setting its
  properties from `state` and Model and mapping its events to messages. The page writes
  only the declared `lf-*` tag.

## Declarations, views, and failures

- **View declarations (`Contribute`).** State keyboard
  scopes (`keys`; `module-input.md`, "Commands and keyboard routes"; rows press a
  `control` selector or send a `message` to `update`) and margin entries (`margin`;
  `module-annotations.md`, "Margin contributions"; actions send a `message`) with
  `Contribute` on drawn nodes in `view`.
- **Members (`options.members`).** A member is a property of the element that gives a
  value of the component's: `{ set?, kept? }` under its name. Use one for an output
  another widget binds (`package-data.md`, "Widget outputs"), a value a page script
  reads or sets, and what the tab keeps (`module-state.md`, "State only this tab
  keeps"). The component reports the members' values, as one record by name, to
  `Members`, an owner `defineWidget` puts over it:
  `reads: { members: { owner: Members, optional: true, report: (model, props) => ({ text: model.draft }) } }`.
  - Read `Members` with `optional: true`, so the component still runs where no owner
    stands over it, as in a Story test.
  - Name each member in the report and again in `options.members`, which holds its
    options. Leaf reads only the names `options.members` lists.
  - Where a member has a `set`, list `MemberSets()` in the component's
    `subscriptions`; a set reaches the component through it, and waits while it
    doesn't stand.
  - Effect UI runs the report in the flush that draws a change, a microtask later, so
    code that reads a member in the task whose message changed it, as a script reading
    back its own set does, gets the value from before. An event the component emits
    reaches the element after that flush, so its listener reads the new value.

  A member with neither `set` nor `kept` is an output: the element says `change` when
  it gives another value, which may be before the draw that shows the value commits. A
  member a script sets says nothing as it moves, so tell the page what the user did to
  it with an event of the component's own, and a kept member says nothing either. Where
  a reader should hear less often than the Model moves, have the report give the
  coarser value. A member can't take the name of a property every element has, such as
  `id`. [`effect-widget.js`](../../../browser/runtime/effect-widget.js), "Members", has
  the rest.

- **Element and node declarations (`declare`, `.prop`, `options.statics`).** Set
  element-level hooks Leaf reads (such as `lfParts` in a `shadow: true`
  widget) with `declare(node, {…})` from a Mount on a drawn node; `declare` returns a
  cleanup function that withdraws only the keys that call still owns, for a Mount that
  can unmount or rebind while the widget stays connected (`effect-widget.js`,
  "Declarations", says when Leaf reads each). Set node-level hooks (such as `lfPreview`)
  with `.prop()` in `view`. Set class statics with `options.statics`: `static answered`
  and `static answerWords` (`module-state.md`, "Declared widget state"), and
  `static lfPatch` (`module-authoring.md`, "Revisions").
- **Comment targets and scroll boxes.** Mark commentable light-DOM parts with
  `data-lf-part`; in `shadow: true`, expose them via `declare(node, {lfParts})`
  (`module-annotations.md`, "Visual parts"). Mark a scrollable box with `data-lf-scroll`
  (named for a reading region; `module-scroll-and-motion.md`, "Reading regions").
- **Words it writes.** Words a widget writes into the page take comments and never appear
  as diffs across versions. By default `defineWidget` draws in a `data-lf-gen="1"` box so
  `named()` skips those words and quotes don't cross into authored text; with
  `shadow: true`, mark generated elements `data-lf-gen="1"` yourself. To show all the
  authored children in one place among drawn markup, as a `<slot>` would (such as a
  group's options between the cells it draws), place `authored(h)` from
  `/runtime/effect-widget.js` in the view; `authored(h, { attrs, props })` also states
  attributes and properties on them by id, and a revision edits them where they stand.
  To interleave chosen authored children inside drawn markup (such as a playground's
  form fields), place them in `h.div.onMount(Outlet({ children }))` with no other
  children, where `children` are their places among the nodes `authoredChildren`
  gives. Either way, read authored children in `options.inputs` via
  `authoredChildren` so those nodes stay the author's words and return on unmount. Words in generated controls
  (`module-controls.md`) are apparatus (uncommentable, dropped in print). Mark
  page-speaking generated words (like a `"selected"` pick mark) `data-lf-said` (commentable
  and printed), and repeated copies of text said elsewhere `data-lf-echo` (printed,
  uncommentable).
- **The page's views.** When a `views` widget holds the page's top-level views (such as
  the first tab set in `main`), Leaf marks it `data-lf-page-views` and reflects the active
  member's id in the URL fragment. User view switches via `viewsOf(holder).show`
  (`module-state.md`, "State only this tab keeps") push a history entry and preserve scroll
  position; programmatic reveals rename the current entry unless its fragment already
  targets inside that member. Back/Forward reveals the member holding the target fragment.
- **`error`.** If a component root fails or `options.inputs` throws, Leaf displays a
  failure box beside the visible authored children and dispatches an `ErrorEvent` named
  `error` on the element, which fails `page check`. A later successful `inputs` read
  clears the box; a failed root stays failed until reconnected. For non-throwing failures
  (such as an unreadable data body), throw from `options.inputs` or dispatch `error` from
  a Mount; a Mount using `failSoft` from `failure.js` shows its box until the next set
  redraws.
- **Component events.** Events declared in the component's `events` schema and emitted
  from `update` reach the surrounding page as bubbling, composed `CustomEvent`s named by
  their lowercased tag.
- **Other hooks** (described in their owning references):
  - Startup and strokes: `lf-presentation`, `lf-page-interface`
    (`module-authoring.md`, "Startup and presentation"), `lf-inspect`
    (`module-input.md`, "Pointer presses").
  - Previews, notices, Copy: `lfPreview()`, `lf-preview`, `lf-preview-ended`
    (`module-previews.md`); `lf-announce`, `data-lf-quiet`, `lf-error`
    (`module-scroll-and-motion.md`, "Notices and spoken words"); `data-lf-copy`,
    `lfCopy()`, `lfBar` (`module-reading.md`, "Code").
  - Naming, references, threads: `lfWord()`, `lfSays()` (`module-reading.md`, "Naming");
    `lfRevealDatum()`, `lfElementsFor()`, `lfDataDatum()`, `lfDatumLabel()`
    (`module-reading.md`, "Following a reference"); `ThreadSeat`, `ComposeThread`,
    `PrimaryReader`, `ThreadPart` (`module-annotations.md`, "Widget-local Thread placement").

## Effect lifetimes

- **Subscription**: use for an outside source that needs no DOM node (media queries,
  tab visibility, `document` events via `HtmlSubscription`, or a keyed
  `Subscription.make(name, deps, build)` stream), and for a listener, guard, hold, or
  DOM-less declaration that lasts while a Model or query state holds, returned only in
  that state even when it sends no message, such as a `beforeunload` warning while a
  draft is unsaved, or
  `HoldPresentation` while a query loads (`module-state.md`, "Asynchronous reads").
- **`options.inputs(element, { get, reread, signal })`**: Leaf reads `inputs` again
  whenever something it read through `get` moves, so pass `get` to each of Leaf's
  readers it calls (`module-reading.md`). For DOM changes no reading carries (such as an
  authored child's attributes), register a listener or observer inside `inputs` that
  only calls `reread()`. Bind it to `signal`, which aborts before the next reading and
  when the root closes.
- **Query**: use for async derived values rendered by `view` (such as highlighted source
  lines; `module-state.md`, "Asynchronous reads").
- **Mount**: use for work needing a DOM node (measuring, hosting an editor, listening to
  authored children, or coordinate-sensitive pointer hits). Attach it to a drawn node
  and find the element from it with `node.closest(tag)`, or `closestAcross(node, tag)`
  from `/runtime/lib/shadow-tree.js` for a widget that draws in a shadow root. Pass as
  args the data its work needs, such as ids and words, and find the nodes it works on
  from the element on each `changes`, by what they state, such as their tag or id,
  since a script that moves one of the element's children out shifts the places of the
  rest. A Mount that works on nodes outside its widget, such as the headings a contents
  widget follows, or on the children of a widget that declares `lfPatch`, also finds
  them again when `lf-page-interface` fires on `document`: an in-place revision can
  replace such a node with one the args describe the same way, which moves no arg. A
  revision that changes the children of any other widget replaces the widget whole,
  and its Mounts start again (`module-authoring.md`, "Revisions"). Keep purely
  local listeners (like `resize` or scroll cancellation) inside the Mount's scope,
  messaging `update` only when Model state needs the result.
- **Mount `changes` and ordering**: `changes` fires when args change under their Schema's
  equivalence. Give large values a field schema unless equal deliveries must be
  distinguished (as `drawn` must;
  `module-state.md`, "Marking drawn data"). Messages from separate Mounts arrive in no
  fixed order, so keep order-sensitive events (such as pointer moves and release) in
  one Mount.
- **Mount timing**: a Mount starts after its draw commits (or before with `beforeCommit`).
  On a connection's first draw, it can start before `defineWidget` stores the root, so a
  member read then may give the previous root's value or nothing. Later `changes` run as the
  Mount's node is patched (before the rest of the view commits, and may skip superseded
  draws), so `changes` work that reads outside the Mount's node or notifies another
  reader first waits for the commit with `afterCommit` from
  `/runtime/lib/effect-helpers.js`, as `Contribute` does. Work waiting on an
  attribute a draw sets (like an iframe's `srcdoc` `load`) starts in `changes`; geometry
  measurements wait for the draw to commit. `readings/effect-root.ts` documents update
  Command and Mount ordering.

## Low-level widget protocol

This section describes the custom-element transport protocol under `defineWidget`. A
`defineWidget` component reaches most of it through `RecordAction`,
`TakeBack`, `Contribute`, `options.members`, and `declare`; what none of those covers, such
as `lf-hold`, `drawn`, or `lf-walk`, it dispatches from a Mount as described here.

- **Dispatching `lf-` events.** From a Mount node, find the host element with
  `closestAcross(node, tag)` from
  [`shadow-tree.js`](../../../browser/runtime/lib/shadow-tree.js). Dispatch element-scoped
  `lf-` events on the element with `{ bubbles: true, composed: true }` (except
  `lf-announce` and `lf-error`, which go on `window` without either option). Leaf reports
  any non-bubbling `lf-` event—or non-composed one inside the element's shadow root or a
  `shadowStage`—as an element failure and ignores it (this check does not apply to
  `pending-task`, `error`, or other shadow roots). Events carrying a promise attach it as
  `complete`:

  ```js
  const hold = new Event("lf-hold", { bubbles: true, composed: true });
  hold.complete = finished;
  element.dispatchEvent(hold);
  ```

- **Building.** `defineWidget` mounts the component on connect, preserves its root across
  DOM moves, and closes the root (and its Model) a microtask after disconnect, so no
  first-connection guard is needed. Quoted-widget rules are in
  `module-authoring.md`, "Upgrade".
- **Drawing.** The root mounts once Leaf finishes its connect-time sets (`state` and
  bound properties), as `connectedCallback` returns or when Leaf sets `state`; widgets
  waiting on bound data draw nothing until it arrives. Later sets draw in Effect UI's
  microtask flush before the next frame, with the element dispatching a `pending-task`
  event the page waits for; the `state`, bound properties and `inputs` one update moves
  reach the component as one set of props. Async Mount drawing dispatches its own
  `pending-task` carrying its promise. When one update changes nested widgets, Leaf sets
  outer `state` before inner `state`. Component-initiated draws (from clicks, timers, or Subscriptions) land
  in the same flush without automatic `pending-task` or `lf-layout` events; if Leaf
  must reread declarations after one, dispatch them from a Mount (or
  report `drawn`; `module-state.md`, "Marking drawn data").
- **`lf-connect`.** Dispatched on connect so Leaf can make connect-time sets before
  `dispatchEvent` returns. Leaf cancels the event when it will set `state` (immediately
  or once state and bound data arrive); for verb-less tags, an empty `state` signals that
  inputs are set. Leaf also injects page styles and comment support into the open shadow
  root of a `shadow: true` widget.
- **`lf-action`.** The event `RecordAction` dispatches on the element with
  `{verb, detail, says?, attempt?}`, where `attempt` ties a draft's `send` to its
  refusal recovery (`module-input.md`, "Text entry and drafts").
- **`lf-undo`.** The event `TakeBack` dispatches with `{verb}` or `{verb, unit}`.
- **`lf-hold`.** Dispatched from a Mount with a `complete` promise while the user holds an
  active drag, grab, or scrub; settle it on end, cancel, or disconnect. While unsettled,
  Leaf defers revisions and Undo so nodes under the user's hand are not replaced (while
  still setting `state`).
- **`lf-commands`.** Says the element set or changed its `lfCommands`, or that
  something its rows read outside `get` changed, so Leaf reads its scope again;
  `Contribute` says it when a draw states different keys (`page check --render` reports
  `unread-commands` if never read, and refuses malformed scopes as element failures).
- **`lf-layout`.** Tells Leaf to re-read element measurements, parts, and thread outlets
  (`module-annotations.md`, "Widget-local Thread placement"). `declare` dispatches it
  automatically (except for keys and `lfPreview`), as does `defineWidget` after set-driven
  draws declaring parts. Dispatch it from a Mount after component-driven draws that
  rearrange parts without resizing.
- **`lf-walk`.** Reports a widget's own step landing (`module-input.md`, "Walks").
- **`lf-error`.** User-facing notice that an action did not take
  (`module-scroll-and-motion.md`, "Notices and spoken words").
