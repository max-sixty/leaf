# Commands, focus, and text entry

Read with [module-authoring.md](module-authoring.md).

## Commands and keyboard routes

A widget declares keyboard commands as a scope object (`lfCommands`) on the element they
apply to. In a `defineWidget` view, build the scope from the Model and pass it as `keys`
to `Contribute`, a Mount from `/runtime/effect-widget.js`, on a node the view draws:

```javascript
h.div.onMount(
  Contribute({
    keys: {
      title: "On a timeline",
      rows: [
        {
          id: "timeline.first",
          title: "First step",
          keys: ["Home"],
          when: step > 0,
          message: Message.PressedStep({ step: 0 }),
        },
      ],
    },
  }),
);
```

On the view's outermost node, the keys cover the whole widget element; on an inner
node, only that node. `Contribute` applies the scope after commit, updates when it
changes, and removes it when a draw leaves `keys` out or the node unmounts. The same
`Contribute` may also give the widget's margin entries (`module-annotations.md`, "Margin
contributions").

A scope has:

- `title`: heading in the command reference.
- `rows`: command rows ("Command rows").
- `when` (optional): boolean or predicate for whether the page has the scope at all; it
  gates the scope's keys and presses as well as its entry in the command reference.
- `ready` (optional): startup readiness predicate (`module-authoring.md`, "Startup and
  presentation").
- `escape: "inner"` (optional): runs this scope's Escape before outer Escape handlers.

A predicate, a `when`, `ready` or `at` of a scope or a row, and a field written as a
function, such as `keys`, `control` or `title`, is given `get` and reads the state it
depends on through it, as `inputs` does (`module-reading.md`), so Leaf reads it again when
that state moves.

Leaf binds declared keys, lists them in the command reference and hints, and sets
`aria-keyshortcuts`. Off Leaf (`module-authoring.md`, "A widget that also runs off Leaf"),
no keys are bound.

Assigning a new scope object replaces the scope and validates its rows (reporting bad rows
as element failures while keeping the prior scope); `null` removes it. Leaf validates a
scope object only once—re-dispatching `lf-commands` with the same object rereads only row
titles and availability, so pass a new object to change rows or titles.

Setting the same scope object on multiple elements (e.g. a widget and its editor) and
dispatching `lf-commands` on each shares one scope without duplicating it; each `Contribute`
Mount creates its own scope. A margin entry's key sends the entry's message
(`module-annotations.md`, "Margin contributions"). Code drawing its own nodes (page scripts
or imperative mounts) sets `lfCommands` and dispatches `lf-commands` directly:

```javascript
const actions = {
  title: "In a classifier",
  rows: [
    {
      id: "classify.pass",
      title: "Pass",
      keys: ["ArrowLeft"],
      contextKeys: ["1"],
      decision: true,
      control: passButton,
      bindingBadge: passHint,
      when: canClassify,
      run: () => classify("pass"),
    },
  ],
};
classifier.lfCommands = actions;
classifier.dispatchEvent(
  new CustomEvent("lf-commands", { bubbles: true, composed: true }),
);
```

### Command rows

- **Identity and display**: `id` is a stable lowercase dotted name (e.g. `draft.save`);
  keep it across copy or key changes. `title` (string or function) names the command;
  `label` overrides the keycap; `description` shows as the command-reference tooltip and
  touch/On Me subtitle. `recommended: true` marks the advised answer on On Me cards;
  `commits: true` marks a commit control (such as `lf-options`' Done) so On Me renders it
  as a commit rather than another option.
- **Bindings**: `keys` lists canonical bindings (`"a"`, `"Shift+a"`, `"Mod+Enter"`) or a
  function returning them. `repeat: true` fires on held-key repeats; `native: true` skips
  `preventDefault`. `travels: true` allows the command to scroll away the activating
  control; other commands keep that control in place (or scroll it wholly into view). Use
  `routes` when one row's keys perform distinct subcommands—each route has `id`, `title`,
  `binding` or `contextKeys`, and optional `when`.
- **Action**: declare at most one of `run()` (key-independent), `runKey(binding)` (receives
  the invoked binding), or `message` (for `Contribute` keys—sends a component message to
  `update`). A row with none describes a browser/outer action, or clicks its `control`.
- **Control and availability**: `control` is the activating element (in `Contribute`, a CSS
  selector matched at or under its node, which Leaf follows through each draw). A list-wide shortcut stays on the list's
  scope; a command local to one row goes in a `Contribute` on that row so every row shares the
  same selector (Chromium caches only a few hundred parsed selectors, so cycling through
  more triggers re-parsing). `when` (boolean or predicate) gates availability, `reach`
  explains why it is unavailable in the command reference (e.g. `in an open draft editor`),
  `runFromCommandReference: false` hides execution from the reference, and `ready` holds
  startup queueing (`module-authoring.md`, "Startup and presentation"). Leaf reads a predicate
  or a computed field again when what it read through `get` moves; re-render `Contribute`
  or re-dispatch `lf-commands` when what it reads from the widget's own nodes or local
  variables changes.
- **Native button wiring**: each button press has one route—the button's own click or its
  row's `run`/`runKey`/`message`, never both. Where a view handles its button's click
  (`.on("click", message)`), the row naming it as `control` declares nothing to run so its
  keys press the button; the view sets `aria-disabled` while unavailable (which Leaf reads
  as the row's availability) and keeps the click from acting then. Where a row names a
  native `<button>` with `run`, `runKey` (passed the row's first key on click), or
  `message`, Leaf runs it for both click and key—omit a separate click handler, don't call
  `control.click()`, and put all guards in `when` (Leaf sets `aria-disabled` and blocks
  clicks while keeping focus). Other controls and native inputs keep their own pointer and
  editing handlers.
- **Landing and back-keep**: `lands(from)` runs right after `run`, and for a `message` row
  before `update` handles the message. It receives the focused element or clicked button
  and moves focus to its returned element (`null` leaves focus).
  Margin entries keep their own focus handling. Android's back gesture invokes Escape; on a
  row whose Escape discards unsent text, also declare `keep` so back closes the editor
  while saving or preserving the draft instead of discarding it.

### How scopes compose

Key events hit listeners on the focused element and ancestors before Leaf scopes (focused
control, enclosing widgets, then page). Calling `event.preventDefault()` claims even a page
key. Document/window listeners see only unclaimed keys; Escape blurs a focused control
after them unless prevented. Leaf intercepts first only while Go-to or reactions are armed,
when nothing is focused, or when focus is scrolled off-screen (non-typing, non-Escape keys
release it).

Inside a Thread outlet (`module-annotations.md`, "Widget-local Thread placement" and "Page
annotation presentation"), keys go to scopes inside and on the outlet, then directly to the
page, skipping enclosing widgets. A scope only claims keys whose rows act (`run`, `runKey`,
`message`, or clickable `control`). Unavailable rows still claim their keys so keys don't
fall through to outer meanings, except an unavailable Escape, which falls through. A
focused text field or select keeps its characters and editing keys (Enter, deletion,
arrows, Home/End, Page Up/Down) ahead of the scopes of widgets around it. So a row that
must answer one of those keys there goes in a scope on the focused control itself; with
`Contribute`, the control is an inner node of the view ("Commands and keyboard routes").

Built-in layer rules need no declaration: type-ahead ARIA widgets (`page-behavior.md`) hold
letters and digits, and leave an item's arrows, and Enter on an item that is no link or
button, to the widget's own scope, so a list of options declares its keys on the list;
open popovers stop Escape; modal dialogs block page keys except the command reference.

Disclosures (`details > summary` and `aria-expanded` buttons) need no row: Leaf handles
Enter, Space, and open/close arrows (Enter and Space only in thread messages) and lists
them in the command reference. Use `/runtime/lib/keys.js` for button and directional-row
keys. Leaf formats key names itself (`module-previews.md`; `module-scroll-and-motion.md`,
"Notices and spoken words"). Add `lf-disclosure-marker` to a flex/grid `<summary>` or
`aria-expanded` button to render Leaf's rotating `::before` disclosure arrow.

### Decisions and forwarded keys

`keys` work inside the widget. `contextKeys` also work on the question the widget asks,
which is the named group round it where there is one (where `Navigate` lands), and from
Leaf's margin controls and threads. A box around the question, such as a card, takes none
of them. Assign stable choice numbers regardless of availability (disabling `1` must not
renumber `2`). The page reserves `m` and `Shift+m` for On Me navigation.

`decision: true` (requires `control`) marks a command that advances, answers, or revises
its obligation; it does not forward keys on its own. Forwarded keys run the original row
when available, so register each command once.

### Inline shortcut hints

Set `bindingBadge` on a row or route to display its shortcut: pass an empty element
positioned over/beside its control (in `Contribute`, as for `control`, a CSS selector
matched at or under its node), or `null` for an automatic corner badge (falls back to a
chip if occupied). A selector that matches nothing reads as `null`, so the row gets the
automatic badge. Leaf positions the element absolutely, lets the pointer through it,
gives it `lf-key-badge` (`module-controls.md`, "Faces for a widget's parts") and fills
the key while active. `leaf package check --render` flags `contextKeys`
with no badge (`shows-context-keys`, [packages.md, "Seeing it"](packages.md#seeing-it)).

### Walks

Use `rowWalk({id, noun, plural, rows, landed?, scroll?, position?, steps?})` for a
focusable row list and spread its two returned rows into the scope: ArrowUp/ArrowDown step,
Home/End jump to ends, and Leaf's panel shows position (e.g. `Entry 3 of 7`) when the list
extends past the viewport. `rows()` supplies current rows; `scroll: false` suppresses
scrolling; `position: () => null` suppresses panel output (e.g. menus announcing their own
positions); `steps` overrides `["previous", "next", "first", "last"]`.

A row whose press carries the user along a list of its own declares `lands(from)`
("Command rows") to move focus rather than moving focus in its `run`; `lands(from)` moves
focus and reports no panel position.

A widget that steps through something itself (such as a diff's hunks) reports where each
step landed for the panel readout—without moving focus—by dispatching `lf-walk` from the
step's `run` (before or after focus moves) on the stop element (or its enclosing drawn part
if stops are not elements):

```javascript
hunk.dispatchEvent(
  new CustomEvent("lf-walk", {
    bubbles: true,
    composed: true,
    detail: {
      noun: "Hunk",
      position: 3,
      total: 7,
      list: [firstHunk, lastHunk],
    },
  }),
);
```

`position` is 1-based. Providing `list: [first, last]` suppresses the panel readout while
both ends are visible. The readout clears early if focus leaves the stop or its element
disconnects; for non-focusable stops (such as chart points), dispatch `lf-walk` with no
`detail` on the same element to clear it immediately. The panel is visual-only—announce the
stop aloud separately (`module-scroll-and-motion.md`, "Notices and spoken words").

### Go-to targets

Visible buttons, checkboxes, radios, and selectable controls built with
`/runtime/lib/controls.js` (`module-controls.md`) are automatically `g` Go-to targets.

## Focus and layers

A key or press that changes what the widget shows, such as a step to another card or
tab, also decides where the user stands next. Only the widget knows what the user does
next there, so it puts them where the key for that acts:

- A step along a row of stops, as in a tab list, lands on the stop it opened, so the
  next arrow steps on from there.
- A step to the next thing to answer, as an arrow through a pile of cards that each hold
  a question, lands on that question with `Navigate` to `{obligation: id}`, the id
  `readObligations(get, card).all` gives (`module-reading.md`, "Reading and opening
  obligations"). It arrives where On Me does, at an answered question too, so the
  question's context keys ("Decisions and forwarded keys") work at once. The widget's
  arrows act there too where its keys stand on the view's outermost node. A card that
  holds no question takes focus itself.

Where a step hides or removes the node holding focus, focus falls to the page's body,
where none of the widget's keys act. So put the user on the destination as soon as it
shows: with `focusDestination` right after `viewsOf(holder).show` returns
(`module-state.md`, "State only this tab keeps"), or with `HtmlCommand.focus` from the
update whose draw shows it. `Navigate` reveals a hidden destination itself, so it need not
wait for `show`.

Inside a component, move focus to a view-drawn node by returning `HtmlCommand.focus` on an
`Html.ref` from `update` (lands after commit as `"move"`). Elsewhere—onto the host element,
a Mount-built node, or an opener outside the widget—call
`focusDestination(element, cause, options?)`:

- `"move"`: navigation to a new destination (no preview, `module-previews.md`).
- `"return"`: restoring the user's prior spot (Escape, closing a popover, redraw fallback).
- `"step"`: widget-internal Tab loop (previews like Tab).
- `"press"`: landing on a control to activate it.

Don't label a return as `"move"` (arrivals can release held news or open options).
Non-controls get a temporary Tab stop while focused; `{caret: [start, end, direction]}`
places a text caret. Focusing never scrolls—reveal separately via
`HtmlCommand.scrollIntoView` (simple `block` alignment on a view node) or `scrollIntoView`
(`module-scroll-and-motion.md`, "Scrolling to a destination").

**Keeping focus across redraws, moves, and removals:**

- **Same-parent updates**: Effect UI patches kept nodes in place (preserving focus, typed
  text, and caret) and moves `.key()` siblings without losing focus (a `contenteditable`
  selection still collapses).
- **State/input-driven moves and removals (`defineWidget`)**: around every draw triggered
  by `state`, bound inputs, or `options.members`, `defineWidget` automatically holds focus
  by `data-lf-datum` (`module-state.md`, "Marking drawn data"): keeping the user's node if
  it survived, else landing on the datum with that key, else the nearest surviving
  `data-lf-datum`, else the widget element (`effect-widget.js` header). To move a row
  across parents (such as sections or columns) while preserving its exact control, typed
  text, and caret, mark each row with `data-lf-datum`. Bind the keyed component with
  `Component.childMany` in the parent's `children` and place it through `h.children`.
  Sibling rows can use `.key()` under one shared parent. For these draws, **write no
  manual focus-restoration code**: no nearest-neighbour lookup, and no
  `focusDestination` or `.focus()` calls for moves or removals that leave rows (use
  `focusDestination(opener, "return")` only when closing the widget's own popover; see
  "Layers").
- **Local message-only draws**: a draw triggered solely by the component's own messages
  (not a `state`, input, or member set) has no automatic datum hold, so where it removes
  or reparents the focused node, its update returns `HtmlCommand.focus` on a ref to
  where the user goes.
- **Live revisions**: mark generated controls with `data-lf-carry` (unique within the
  nearest authored ancestor with an `id`, or the widget itself inside a shadow root) so
  revisions transfer focus to the replacement.

Read current focus from the DOM's `activeElement` (`document`, `shadowRoot`, or
`element.getRootNode()`); it stays populated when the window is unfocused (unlike
`:focus`), and Leaf rereads scopes on every focus change.

Focus and press helpers:

- `placeOf(get, node)`: resolves a margin entry or thread card to the page passage or
  obligation it represents.
- `onCurrentLocation(read)`: calls `read(node, cause, left)` synchronously on focus changes
  (including declared shadow roots); `cause` is `"return"`, `"press"`, `"step"`, `"move"`,
  or `"drop"` (`null`). Returns unsubscribe; register in a Mount, Subscription, or
  `whileConnected`.
- `onPressAway(away, dismiss)`: fires `dismiss(path, from)` before click on primary presses
  that start and end where `away(path)` is true, ignoring cancelled touch scrolls. Returns
  unsubscribe.
- `onPress(begin)`: tracks primary pointer presses through compatibility events. Passive
  `begin(pointerdown, path)` may return `end(event, completed)` (`false` on cancel,
  context menu, or leaving document), which may return a callback run after compatibility
  mouseup/click. Unsubscribe and cancel active work when the Mount or `whileConnected`
  scope closes.
- Use `/runtime/lib/roving.js` for single-Tab-stop arrow-key control groups.

Focus styling attributes and parts:

- `data-lf-focus` / `data-lf-focus-within` mark current focus; draw rings from
  `data-lf-focus-visible` / `data-lf-focus-visible-within` (follows `:focus-visible` plus
  keyboard routes; text editors show their entry cue).
- On shadow elements with `part`, Leaf mirrors those names without `data-` as part tokens
  (e.g. `::part(handle lf-focus-visible)`). Style the part directly, never via an ancestor's
  attribute.
- To ring an enclosing box when an inner control focuses, declare
  `--lf-focus-box: <selector>` on the control (e.g. `.row > input { --lf-focus-box: .row; }`).
  Leaf marks the nearest matching ancestor with `data-lf-control-focus` and
  `data-lf-control-focus-visible`. Never query focus with `:has()` (causes whole-page
  restyles in Chromium).
- Leaf hides its own obligation ring while visible focus is inside the obligation.

### Layers

Use native popovers and dialogs (`showPopover`, `hidePopover`, `showModal`, `close`, or
`popovertarget`). Because native closing only restores focus while focus is inside—and
Safari/Firefox on macOS don't focus clicked buttons—always call
`focusDestination(opener, "return")` when closing a popover or dialog from an in-layer
choice (or closing any manual popover). Manual popovers handle Escape as a normal command
row.

Connect trigger buttons via `popovertarget` or `showPopover({source})`, with
`aria-expanded="false"` (Leaf keeps `aria-expanded` synced and focuses `popovertarget` on
open). To focus an inner control on open, call `focusDestination(control, "move")` on the
popover's `toggle` event when `newState === "open"`. Give popovers class `lf-popover` for
Leaf's raised surface and control ground; set only placement, size, and padding in widget
CSS.

### Delayed work

Before awaiting async navigation (loading a file or renderer), capture
`const intent = retainUserIntent()` inside the initiating gesture. After each await, move
focus or scroll only while `intent()` is true (any user press, key, scroll, blur, or focus
move turns it false). Wrap surface transitions that move focus in
`intent.handoff(() => changeSurface())` so the transition doesn't cancel intent (returns
`false` if focus already moved). `OpenThread` handles this automatically
(`module-annotations.md`, "Reading and acting on Threads from a widget").

### Pointer presses

- **Click takeover**: act only on primary button with no modifiers so modified clicks keep
  native behavior.
- **Clickable containers**: ask `aimedAt(event, container)` what a click targeted—it
  returns `container`, an interactive descendant/ancestor, or `null` for text selections
  (keyboard Enter/Space clicks are never selections). Act only when it returns `container`
  or a control your module placed inside it.
- **Preventing thread open**: clicks on annotated non-control elements (cards, marks,
  phrases) open threads unless a handler calls `event.preventDefault()`.
- **Active drags/scrubs**: dispatch `lf-hold` (`module-widgets.md`, "`lf-hold`") and render
  drag progress from Model rather than imperatively moving nodes.
- **Stopping motion**: subscribe with `onUserInput(callback)` to freeze animations before
  Leaf handles input (check event target; don't consume the event; unsubscribe on
  disconnect). Listen for `lf-inspect` on drawn elements to freeze visuals before drawing
  strokes sample coordinates.

## Text entry and drafts

Build text inputs with generated control tag `leaf-text` (`module-controls.md`), Leaf's
Markdown editor (textarea-like; fires `input` only on user edits). Keep any replaced prose
visible until the field matches `:state(ready)` so scroll height stays stable. On touch,
Leaf enforces a minimum font size of `--lf-entry-floor`; match replacing text with
`font-size: max(var(--lf-entry-floor), 1em)`.

Seed `.value` before wiring, then call `wireInput(box, options)` once `box` is inside its
container. Physical keyboards send on Enter (Shift+Enter inserts a newline); Mod+Enter
sends anywhere; touch uses the send button. Set boolean `one-line` before wiring so Enter
sends on all keyboards, Shift+Enter does nothing, and pasted newlines become spaces.

`wireInput` options:

- `sendClass`: placement classes for the send button (default `""`).
- `sends`: button action wording.
- `hint`: placeholder (Leaf appends key hints while focused on a physical keyboard).
- `save(value)`: called with the full draft on each edit.
- `send(text, raw, owns)`: called on send with trimmed and raw draft.
- `busy()`, `hasContent(raw)`: hold sending back when needed.

`wireInput` returns `sync`: `sync.value()` reads the full draft (including pasted images),
`sync.load(value)` replaces it, `sync()` repaints after state changes, and `sync.button()`
returns the current send button or `null`.

`wireInput` wraps the field in `.lf-compose-field` with its send button,
`.lf-compose-error` (refusal reason), and `.lf-compose-placeholder` (hint). Style
placement from your sheet using `--lf-compose-pad-block` and
`--lf-compose-pad-inline-start` on `.lf-compose-field`, and override `--lf-field-end-room`
on the box if you move the send button.

Server-backed drafts survive reloads, revisions, and tab closes across all devices. Create
one with `draft(ctx)` using a page-unique key (e.g. `option:${id}`):

- `read()`: returns stored `{text, payload}` or `null` (seed with `read()?.text ?? ""`).
- `save(text, payload)`: persists edits from `wireInput`'s `save`.
- `watch(callback, {input: box})`: runs `callback(text, payload)` on external changes
  (other tabs, sends, refusals); load via `sync.load(text ?? "")` and clean up with the
  Mount or `whileConnected`.
- `send(owns, deliver)`: called from `wireInput`'s `send`; invokes
  `deliver(attempt, payload)` if the box still matches and `owns()` is true, and resolves
  to what `deliver` returns (or `null` if the box no longer owns the draft or the page is
  reloading). One `attempt` stands for one version of the words, so reload retries reuse it.
- `clear()`: drops an unchanged draft quietly.
- `discard()`: drops a changed draft with undoable "Edit discarded" recovery (⌘Z restores
  via `watch`'s `resume`). Call only when the draft differs from existing text.

`lf-options-addition.js` is the worked example.

For CodeMirror 6, construct the class returned by `leafEditorView(codemirror)` instead of
`EditorView` so focus and scroll reveals route through Leaf, passing your package's
`/vendor/<bundle>.js` namespace (`Compartment`, `Direction`, `EditorState`, `EditorView`,
`StateEffect`).
