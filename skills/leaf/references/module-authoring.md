# Authoring behavior modules

Read this file before writing browser behavior: a page script, a page-owned widget, or
a reusable package widget. [page-behavior.md](page-behavior.md) covers where a script
goes, its imports, and how long it lives across revisions. A widget's declarations are
in [packages.md, "A widget"](packages.md#a-widget), its module and component model in
[module-widgets.md](module-widgets.md), and its state and data sources in
[package-data.md](package-data.md).

## The interface

Each capability a package leans on Leaf for has one form:

| A package leans on Leaf for                    | The form it takes                                      | Described in                               |
| ---------------------------------------------- | ------------------------------------------------------ | ------------------------------------------ |
| What Leaf must know before any module runs     | A key of the tag's declaration                         | `packages.md`, "A widget"                  |
| What changes while the page runs               | A prop, a Command, a shared `UiAtom`, or a declaration | `module-widgets.md`                        |
| What a widget and a page's author both need    | An element Leaf defines on every page                  | `module-state.md`, "Time readings"         |
| What only Leaf can do or know                  | A function, a Command service, or a shared `UiAtom`    | "Functions"; `widget-services.js`          |
| A theme's choice                               | A custom property the sheet reads                      | `package-themes.md`, "Theme tokens"        |
| A fact about where the widget's box stands     | A custom property Leaf or a Layout sets                | `packages.md`, "Styles and composition"    |
| What the widget's box tells Leaf               | A custom property the sheet sets                       | `package-themes.md`, "A theme change"      |
| Leaf's look for a part the widget draws        | A control built by its role, or a class                | `module-controls.md`                       |
| A part of an element Leaf builds in the widget | A class on that part                                   | `module-input.md`, "Text entry and drafts" |

Standard HTML, CSS, and browser APIs belong to the platform, not Leaf's interface, and
nor does `/runtime/lib/` ("Shared web code"). Scroll and sticky-header custom properties
are in `module-scroll-and-motion.md`, and resolved-thread parts in
`module-annotations.md`.

For capabilities outside props, Commands, shared `UiAtom`s, and declarations (reading
page words or obligations, holding scroll or focus, keeping a draft), import from
`/runtime/widget-api.js` ("Functions"): read through them in `options.inputs`, and call
them from a Command when no Leaf Command service covers the act (`module-widgets.md`).
Of Leaf's other runtime modules, import only those listed in `$public-modules` in
`browser/runtime/kernel-registry.json`: `effect-widget.js`, `widget-services.js`,
`threads.js` (`module-annotations.md`, "Threads module"), `portable-api.js` ("A widget
that also runs off Leaf"), and `/runtime/lib/` ("Shared web code"). Each module's header
gives its contract.

Don't reach into Leaf's chrome DOM to read or style its elements, and don't copy a
runtime helper. To check whether a node stands inside Leaf's chrome (such as a widget in
a reply or dialog), test `.lf-chrome` with `closestAcross` from
`/runtime/lib/shadow-tree.js` (`module-reading.md`, "Reading the page").

### Functions

Every export of `widget-api.js` is indexed here under the section that describes it.
Each function's full contract is in the header of the module `widget-api.js` re-exports
it from; functions acting on the DOM take their element first.

In this file:

- "Connection lifetimes": `whileConnected` (connection-scoped listeners outside a Mount).
- "Startup and presentation": `afterPresentation`, `whenNear`, `growthIsSeen`,
  `whileInterfaceConnected`.
- "Retained nodes": `setChildLists`, `move`, `setRenderedChildren`.
- "Shadow stages and styles": `shadowStage`.
- "Scheduling paints": `frameFor`.
- "Contained examples and scoped appearance": `mountSample`, `wear`.

In [module-state.md](module-state.md):

- "State only this tab keeps": `keptInTab`, `viewMembers`, `openingView`, `keepView`.
- "Time readings": `clockValue`.
- "Editing a bound file": `boundFile`.

In [module-reading.md](module-reading.md):

- "Reading the page": `says`, `named`, `phrasing`, `elementById`.
- "Naming": `nameOf`, `titledElement`, `anchorLabel`.
- "Markdown": `pageLinks`.
- "Code": `langForPath`, `dressCode`, `copyControl`.
- "Media URLs": `scopedMediaUrl`.
- "Reading and opening obligations": `readObligations`, `answerWords`.
- "Work hierarchies": `readWork`.
- "Page history and reports": `readHistory`, `readReports`.
- "Reading version changes": `comparisonChanges`.

In [module-input.md](module-input.md):

- "Walks": `rowWalk`.
- "Focus and layers": `focusDestination`, `placeOf`, `onCurrentLocation`,
  `onPress`, `onPressAway`.
- "Delayed work": `retainUserIntent`.
- "Pointer presses": `aimedAt`, `onUserInput`.
- "Text entry and drafts": `wireInput`, `draft`, `leafEditorView`.

In [module-scroll-and-motion.md](module-scroll-and-motion.md):

- "Reading regions": `scrollerFor`, `showReadingSubject`.
- "Holding the reader's place": `holdPlace`, `HeldReading`.
- "Scrolling to a destination": `scrollIntoView`, `alreadyShown`, `scrollersOf`,
  `landingInsets`, `shownWindow`.
- "Motion": `motion`, `backgroundFlash`.

In [module-annotations.md](module-annotations.md):

- "Margin contributions": `presentContributionEntry`.
- "Reading and acting on Threads from a widget": `readThreads`, `agentName`.
- "Owning the primary conversation presentation": `registerThreadPresentation`.
- "Widget-local Thread placement": `threadSurface`.
- "Page annotation presentation": `placePageThreads`.

In [module-previews.md](module-previews.md):

- "Previews": `placePreview`.

In [module-controls.md](module-controls.md):

- "Generated controls": `asSearchField`.

### Shared web code

`/runtime/lib/` holds shared web utilities (control constructors, time axes, ranks,
syntax colors, exception formatting) that keep no page state, call nothing of Leaf's,
and also work off Leaf. Import modules by path directly; like `widget-api.js`, they can
change across Leaf updates. See [`browser/runtime/lib/`](../../../browser/runtime/lib/)
and each module's header (`.ts` beside `.js` for types).

## What a behavior module owes

A widget owes all of the following; a page script owes only what `page-behavior.md`, "A
page script", lists.

- Define the widget with `defineWidget` and tie every Mount listener, observer, or
  registration to the Mount's scope ("Connection lifetimes").
- Wire no input inside an exhibit (`data-lf-exhibit`; "Upgrade").
- Read page words with `says()` and name parts with `named()`, never `textContent`
  (`module-reading.md`, "Reading the page"; portable widgets omit both, see "A widget
  that also runs off Leaf").
- Build injected controls with `/runtime/lib/controls.js` (`module-controls.md`) and
  keep widget-written words marked `data-lf-gen` (`module-widgets.md`, "Words it
  writes").
- Keep visible geometry stable as state updates ("First paint") and meet
  [interface-goals.md](interface-goals.md).
- Schedule paints with `frameFor`, observe sizes via `/runtime/lib/frame-pass.js`, and
  skip no-op DOM writes ("Scheduling paints", "Writes that change nothing").
- Put each state in its proper home (`module-state.md`, "Where a widget keeps its
  state"): recorded gestures via `RecordAction`, transient interaction in Model, per-tab
  view choices via `KeepInTab`.
- Declare keyboard routes from the view with `Keys` (`module-input.md`, "Commands and
  keyboard routes").
- Move focus with `HtmlCommand.focus` or `focusDestination`, never `element.focus()`
  (`module-input.md`, "Focus and layers").
- Animate with `motion` or CSS transitions, never `element.animate`
  (`module-scroll-and-motion.md`, "Motion").

## Upgrade

A widget inside an active `exhibit` (such as `lf-sample`) is quoted and stands under
`[data-lf-exhibit]`. Its verbs are never `available`; before wiring drags, commands, or
other inputs, check `element.matches("[data-lf-exhibit] *")` (e.g. in `options.inputs`).
Presentation and view state still run.

Failures in the component or `options.inputs` render beside authored children and report
an `error` (`module-widgets.md`, "`error`"). A Mount whose own work fails reports it via
[`failure.js`](../../../browser/runtime/lib/failure.js).

## Connection lifetimes

Revisions and threads can disconnect and reconnect a widget. `defineWidget` closes the
component root and each Mount's scope on disconnect, so acquire Mount resources with
`Effect.acquireRelease`:

```js
const FollowResize = Mount.make("FollowResize", {}, (node) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const schedulePaint = frameFor(node, () => measure(node));
      const sizes = sizeObserver(schedulePaint);
      sizes.observe(node);
      return sizes;
    }),
    (sizes) => Effect.sync(() => sizes.disconnect()),
  ).pipe(Effect.as(Component.noop)),
);
```

See [Effect lifetimes](module-widgets.md#effect-lifetimes) for choosing between
Subscriptions, `options.inputs`, Queries, and Mounts.

Outside a Mount, use `whileConnected(element, start)`: Leaf runs `start(signal)` on
connect and reconnect, aborts `signal` and runs the returned cleanup on disconnect
(never retrying if `start` throws), and returns a disposer. DOM moves within the page do
not disconnect. During a revision replacement, the old element's `whileConnected`
cleanup runs synchronously before the new element's `start`, so singleton registrations
(such as `registerThreadPresentation`) must use `whileConnected` even from a Mount
(ending it on release), because a Mount's root closes a microtask after disconnect. Have
`start` restore what cleanup removed, dropping unfinished work while keeping finished
nodes.

## Revisions

By default, a revision that changes anything inside a widget replaces the element whole,
losing open view state. A widget that draws beside untouched authored children can opt
into in-place patching with `statics: { lfPatch: "members" }` on `defineWidget`: Leaf
keeps the widget and patches authored text, attributes, and child order in place.

Even with `lfPatch`, Leaf replaces:

- Nested widgets unless they also declare `lfPatch`.
- Any element missing authored nodes (including whitespace between children, which
  `setChildLists` strips; "Retained nodes").
- The widget itself when its own attributes change, or—if it declares `content: members`
  or `views`—when direct children are added, removed, reordered, or have attribute
  changes. Widgets with `content` `data`, `markdown`, or `empty` are always replaced.

Do not declare `lfPatch` if the module reorders authored members itself (like `lf-board`),
since patching would restore authored order without re-setting `state`; let replacement
rebuild and preserve focus with `data-lf-carry` (`module-input.md`, "Focus and layers").
Because an in-place revision does not redraw a kept widget, observe authored children
with a `MutationObserver` (never observing widget-drawn nodes) if the view depends on
descendant changes.

## Startup and presentation

Authored markup renders immediately; `body[data-lf-presented]` is set once first
complete presentation finishes (from server state, or authored markup offline). Leaf
suppresses arrival transitions until then (including in shadow stages), but does not hold
dialogs or popovers—open those only after presentation or from a user gesture.

Printable keys typed during startup queue until `body[data-lf-upgraded]`. Declare
`ready()` on a command scope, row, or route to keep queueing while inputs load;
`decision: true` rows wait until saved state loads.

Two `document` startup events fire: `lf-presentation` once when first complete layout is
ready (take initial geometry measurements here), and `lf-page-interface` at startup and
on each in-place revision (rebuild authored-structure UI and pass async prep to
`detail.present(promise)`). For page scripts targeting a widget's methods,
`whileInterfaceConnected(element, {declare, connect})` runs `declare()` once, then
`connect(signal)` at the first `lf-page-interface` (holding presentation until it
returns) and on each reconnect (see the playground package's author instructions,
"Stateful previews").

Defer non-urgent heavy work with `afterPresentation(() => …)` (accepting a promise for
already-started work that moves nothing visible) or `whenNear(element, () => …)` (returns
a cancel function). Checks wait on started work, and `page check --render` triggers
`whenNear`. Before deferring work that changes element height, check
`growthIsSeen(element)`: if growing now would shift visible content, report it with a
`pending-task` event (`module-widgets.md`, "Drawing") so it finishes before presentation.

### First paint

- Draw the complete widget in one place (its component's `view`) for fresh mounts,
  thread messages, and updates alike—never add a second initial renderer.
- Reserve the widget's initial box in `defaults.css` (`packages.md`, "Seeing it"). A
  shadow template uses native `<slot>`s so authored children stay in light DOM.
- When markup cannot determine height, declare `height` in `registry.json`. Any widget
  declaring `height` or drawing from a data body has a Mount add `.lf-rendered` once its
  drawing stands; Leaf then releases the reserved height, hides non-verbatim data-body
  sources, and excludes their `<pre>` from page words. Use `.lf-rendered` (not
  `:defined` or `:only-child`) in package CSS to switch off stand-ins, since `:defined`
  matches before drawing arrives and `defineWidget` inserts its view container first.
- A single-active-member widget declares `views: {members: "selector"}` matching direct
  authored children by start-tag attributes (avoid `:has()`, which can flip during HTML
  streaming), manages views per `module-state.md`, "State only this tab keeps", and
  declares `flow` alongside its members when they share the page's column/sidebar layout.

## Rendering

### The view

`view` draws into the box `defineWidget` provides (never mutating authored children) on
mount and in Effect UI's microtask flush (`module-widgets.md`, "Drawing"). Read Leaf's
state from props on each draw without copying it into Model, and avoid binding initial
defaults onto browser-owned properties. Keyed children (`.key(…)`) preserve nodes across
sibling reorders; use a keep-alive child when moving a node between parents
(`module-input.md`, "Focus and layers").

`h.lazy`'s documentation in Effect UI's `View.ts` says which calls it reuses. Its cache
belongs to the component instance, and a draw that reuses a lazy part skips the lazy
calls inside it, so their entries expire with that draw and build again on the next
miss. Where a part's own cache must survive its parent's draws, such as a file's rows
in a diff, draw the part as a child component keyed by what it shows.

### Retained nodes

To place nodes a module retains (such as authored members ordered from a Mount's
`changes`), use:

- `move(parent, node, before)` — moves one node.
- `setChildLists([[parent, nodes], …])` — sets each parent's children in place (stripping
  other nodes, including whitespace) and moves nodes across parents in one pass, outer
  parents first.
- `setRenderedChildren(parent, nodes)` — for module-owned subtrees, patches changed text
  only and preserves text selection.

These helpers preserve focus across reorders (unlike plain `append`
or `insertBefore`). Moving a focused editable still collapses native selection;
[`effect-widget.ts`](../../../browser/runtime/effect-widget.ts) restores a focused Leaf
editor's selection when the widget moves.

### Shadow stages and styles

Declare `shadow` in `registry.json` if users should quote and comment on words inside a
shadow root; undeclared shadow roots are opaque to comments.

`defineWidget` with `shadow: true` automatically receives page stylesheets and comment
support (`module-widgets.md`, "`lf-connect`"); pass `styles` (CSS text) alongside
`shadow: true` to adopt widget-owned rules once per tag before first paint. Use `<slot>`
in `view` for authored children and read presentation inputs via `options.inputs`. Both
`shadow: true` and the `shadow` declaration are needed when a shadow widget should also
be commentable.

For an imperative renderer in a Mount, stage a retained drawn container with
`shadowStage(node, nodes)` (never `attachShadow`): it applies the same styles and
returns the root. Because `shadowStage` clears light children and provides no slots, read
inputs before staging. Off Leaf, `shadowStage` stages only the renderer's content.

Wrap module-authored stylesheet text in `@layer lf-base { … }` so it sits above the
page's `base` layer and below Layouts, package overrides, and unlayered page rules.

### Scheduling paints

`frameFor(element, paint)` returns a coalesced scheduler for the next render; it is a
no-op while disconnected and cancels pending paints on disconnect (reschedule in
`start`).

For other frame callbacks and resize observation, use
[`frame-pass.js`](../../../browser/runtime/lib/frame-pass.js) instead of
`requestAnimationFrame` and `new ResizeObserver`, so Leaf knows when rendering and sizes
have settled. Use native `requestAnimationFrame` only for continuous playback until the
user stops it. Size-observer callbacks must schedule work via `frameFor` rather than
drawing synchronously (avoiding ResizeObserver loop errors in `page check`).

### Writes that change nothing

Redundant DOM writes still trigger screen-reader notifications and repaints. Write
attributes or text only when changed; use `toggleAttribute(name, force)` instead of
`element.hidden = …`, and round measured lengths to 1/64px before writing styles.
[`keeps.js`](../../../browser/runtime/lib/keeps.js) provides guards for attributes,
text, and lengths.

## Contained examples and scoped appearance

`mountSample(frame, {template, window})` (or `{source}` for a full generated HTML
document; `live-samples.md`) asynchronously mounts an isolated Leaf page in an iframe
(`window` defaults to `false`; `true` gives full-window layout). Await the returned host
and its `ready` promise before reading presentation. Call `reset()` to reset history,
`setWindow(boolean)` to toggle layout, and `destroy()` on disposal. Block frames size to
their child automatically (don't set height); window frames keep CSS height.

The host's `ready` promise updates on reload, and `on(type, callback)` subscribes to
`loading`, `departed`, `input` (`{type}`), and `current-location` (`{focused}`),
returning an unsubscribe function. `restoreCurrentLocation()` restores the child's last
focused control; `showThread(id, {surface, status, signal})` opens a child Thread
(`surface: "panel"` opens in the child's panel filtered by `status`) without stealing
focus. Both wait for `ready` and reject if the child is replaced or destroyed.

`wear(element, {attributes, properties})` applies a complete scoped appearance on a
package-owned element using public theme inputs (`package-themes.md`), removing keys
omitted on later calls and propagating to contained samples (including first paint and
resets; an inner `wear` overrides an outer one). Do not use it to write Leaf's computed
geometry or style another package's internals.

## A widget that also runs off Leaf

A widget that also runs on a plain page without Leaf imports `/runtime/portable-api.js`
(never `widget-api.js`, which can't load off Leaf), `effect-widget.js`, `widget-services.js`,
`threads.js`, and `/runtime/lib/`. See [`portable-api.js`](../../../browser/runtime/portable-api.js)
and [`threads.js`](../../../browser/runtime/threads.js) for the portable exports. The host page serves `browser/runtime/` and `browser/vendor/`
(from `leaf --root`) at `/runtime/` and `/vendor/` (or maps them with an import map),
loads the widget module, gives it a box, and links `portable.css` beside `/widgets/`
(`packages.md`, "Styles and composition").

Because `says()`, `named()`, and `motion` are not portable, portable widgets omit them on
Leaf too:

- Read part names from attributes (like `lf-timeline`'s `label`) and data bodies via
  `data-body.js` or bound inputs (`module-reading.md`, "Reading the page"), never
  `textContent`.
- Animate with CSS transitions gated by
  `@media (prefers-reduced-motion: no-preference)`.

On a plain host, `state` stays `undefined`, Leaf Commands record nothing, server
requests fail, `keptInTab` returns `null`, `langForPath` uses shipped defaults, and Leaf
binds no keys, previews, comment targets, or announcements. Buttons that must work off
Leaf handle their own `click` listener (with a command row naming `control` and no
`run`, using `aria-disabled` for availability; `module-input.md`, "Command rows").
`lf-motion` and `lf-timeline` are the worked examples.
