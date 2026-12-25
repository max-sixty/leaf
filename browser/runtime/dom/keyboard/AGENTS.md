# Keyboard runtime

The keyboard's modules stand in three directories of the runtime, each importing only
the ones listed before it:

- `dom/keyboard/`, this one: the reading of what each key does where the user is, the
  listener that hears a key, and how an owner reports its commands and hears a press.
- `readings/key-badges/`: the hint codes and key chips painted over the page, and where
  they stand.
- `panel/page-keys/`: the keys the page itself answers, such as a link's or a
  disclosure's, and the features built on the reading: Go-to, the command reference and
  the touch rows.

This file holds the keyboard policy they share. Each module's header owns its contract:
`key-reading.ts` the fields of a scope and a row and the order a key is read in,
`key-scopes.ts` how a view reports and hears a press, `outside-keys.ts` the one door for
an owner outside Effect UI, `keyboard.ts` when Leaf hears a key.

## Ownership

A command is one capability, owned by the layer that implements its result; a binding is
a key that invokes it; a scope says where the binding applies. The owner of a command
reports it as data from the state that draws its control: its keys, its words, whether it
can run now, and the address that names what it acts on (`of`), never a callback or an
element. The listener, the close request, `?`, tooltips, key chips, announcements, the
Leaf menu's rows and `aria-keyshortcuts` all read one reading of those reports, so a
control shows only a key that runs it, and a capability is reported once.

A press decides nothing. It reaches the owner by the command's address, and the owner
checks that it still offers the command and does what the control's click does. A view
reports with `KeyScopeRows`, or `KeyScopeHere` for a scope the page may hold many of; a
widget with `withKeys` (`../../effect-widget.ts`); an owner still outside Effect UI with
`declareKeys`, which carries its report in and a press back out and decides nothing.
Availability comes from state read through `get`, never from the document read as a
scope is computed.

Core owns commands on the page, the chrome, navigation, comments and shared thread
state. A widget owns commands that read or change its content, reported while it is
drawn. A new place in Escape's order or among the modes takes its place in
`key-reading.ts`' `PLACES`.

Report every key whose action Leaf lists, offers through another control, or orders
against another scope. A focused control may handle its own editing and navigation
locally. A page's own code may answer a key itself, with a listener on its own element
that prevents it. That key works while focus is in the element, but gets none of what a
reported row gets, and the command reference still lists Leaf's own command for it there.

The command reference lists only what works where `?` was pressed: each key it shows
beside a command is one whose press there runs it, so a scope's commands appear once the
user is in it (`panel/page-keys/command-reference.ts`).

## Scopes and places

Leaf determines the user's current key scopes by starting at the focused element and
walking up its DOM ancestors: each element with `data-lf-key-scope` lists the scopes
active there, ordered from nearest to farthest (`key-location.ts`). The names in the
list are separated by spaces, so each scope's name is one word, such as `draw-mode`. The
type check refuses a place named with a space (`key-reading.ts`, `PLACES`). Because
scopes follow the DOM tree, a thread rendered in the margin, the panel, or a widget
inherits whatever scopes surround it, and moving focus notifies only the scopes entered
or left. When one logical scope appears in several places (such as a question whose
number keys work from its thread, its Questions card, and the authored group around the
widget), each of those elements names that scope in `data-lf-key-scope`. One exception
reaches outside the DOM climb, from a selected tab to its panel's question
(`key-location.ts` header).

Most scopes attach `around` the DOM elements that name them; some register instead at a
slot in `PLACES` (`over`, `open`, or `page`), which no element orders. `key-reading.ts`'s
header defines the innermost-first lookup order across all scopes and explains why a
nearer scope retains a key even while its command is disabled. To give one of a focused
control's own editing keys an action (such as making Enter submit a comment field; see
`key-reading.ts`, `controlKeeps`, for the keys controls reserve), declare that command in
a scope on the control itself. A surface that captures the entire keyboard declares `claims: "all"`.

Leaf hears a key aimed at the page's content on the document, as Effect UI does
(`keyboard.ts`, `KeyListener`): after the listeners on the focused control and on each
element around it, `body` among them, the page's included. Any key whose default is
already prevented by then stays with the handler that prevented it. A key Leaf takes
stops there, so a page's listeners on the document and the window, which stand after
Leaf's, hear only the keys Leaf leaves.

Leaf's keys work the same on every page, so a key on one of Leaf's own surfaces is
Leaf's before any listener of the page's outside it but one in capture. Such keys, and a
key at a control out of sight, are handed to the keyboard short of the document
(`base/field-keys.ts`, `handKey`), and one Leaf runs there reaches none of the page's
listeners in bubble:

- a key pressed in Leaf's chrome, at the chrome's root, after the chrome's control;
- a key typed into one of Leaf's fields, at the field, which keeps every such key from
  the page;
- in capture, a key aimed at the page while a surface standing over it claims every key,
  as Go-to does, and a key at a control out of sight, which lets go of it
  (`panel/page-keys/controller.ts`).

## Escape

Escape closes one step of the current interaction and lands the user on that step's
parent. Both depend on what is open now, never on the route that opened it. There is one
order of what closes next (`key-reading.ts`): what stands over the user, then the focused
control's own step, then steps inside the surface the user is in, then the surface,
then the surfaces open beside it and the page's own steps, in the order of `PLACES`.
Native modals and popovers keep the browser's order, and a layer over the user outside a
modal they are in takes no Escape from inside it. The platform's close request, such as
Android's back gesture, takes the same step (`keyboard.ts`, `CloseRequests`), unless the
row is `keyOnly` so Back traverses history instead (as from a thread opened over a panel
list); the last step, letting go of a control of the page's, waits until the page's own
listeners have had the key, so a popup open on that control closes first. After a finger's
press there is no last step, so back leaves the page.

- The document is the base. One more Escape returns focus to the containing page in a live
  sample, or notifies a connected embedding host (`base/embed-host.js`).
- A preview standing over the page is the first step: Escape puts it away and does
  nothing else (`annotations/previews.ts`).
- Page modes and targeting modes share one slot (`dom/page-modes.ts`). Opening a
  reading or writing surface leaves them, keeping drafts and ink, except a thread the
  panel opens as a send's last resort, which keeps the mode; it and the surfaces opened
  inside a mode close before the mode does. Interrupts stack over what is open and give
  it back; arming Go-to disturbs nothing.
- A surface's own state, such as Threads' search, clears before the surface closes.
  Page-side selections, targets and margin rows coexist beside a view the floating
  panel opens, and focus decides which answers first.
- An anchored comment box returns to its element, a reply box to its thread, a find box to its panel,
  and a layer opened from the floating panel's menu to the panel. Send leaves a box for
  its thread as Escape does (`records/thread/landing.ts`).
- A selected destination, such as a thread, a question or a heading, steps back to the
  document through `letGo` (`dom/focus-layers.ts`), landing beside it while it is in
  view, else on the visible block, not on the control that opened it, so Tab carries on
  from there. A thread's card about something that takes focus and carries its widget's
  keys, such as a table's row or a chart, steps back onto it while it is in view, so those
  keys go on. Page Map returns focus to whatever opened it.
- Go-to, target hints, page search, reactions and the command reference own the keyboard
  while active and handle their own exit. Escape closes a surface even if it was open
  before the interaction began, and closing one with the pointer focuses the control
  that reopens it.

A mode the user stands in, such as Draw mode or Go-to, says so (`mode`): the panel
names it beside a ✕ that runs its way out from any step inside it.

## Page grammar

Page scope holds commands about the page; a surface's scope holds commands about its
contents, and may reuse a page key for the same intent with a nearer destination. A
page-level letter must be useful on every page; any other control is reached by Tab,
native activation, a question's digits or Go-to hints. A lowercase letter steps a walk
forward and Shift steps it back, wrapping at either end. A walk with nothing to step
through says so in the panel (`notice`), or that its list can't be had while the server
is offline, so its letter is live on every page. A question's answers take its widget's
digits (`1`–`9`), and they answer it wherever the user is in the question.

## Touch routes

Every page-level command that has a keyboard shortcut but no direct tap or scroll
gesture must appear as a menu row in the page controls (`base/page-controls.ts`). That
row is generated from the command's `touch` field (`panel/page-keys/touch-controls.ts`),
and tapping it dispatches the command by its address just as pressing the shortcut does.
Scoped actions already have controls beside the content they act on, so their command
rows omit `touch`. For the innermost active mode (`mode`, such as Draw mode or page
search), the floating panel shows its exit action as the `✕` button
(`panel/panel.ts`). Touch screens have no hover, so tooltips are unreachable by
touch; information a task needs must appear on the page (`browser/AGENTS.md`, "Pointing
reads; pressing acts").

## Testing a binding

Test a changed binding inside and outside its scope and inside any native editor the
scope contains, and check that every way in has a matching way out. A test reads what a
key does from the reading (`keyReading` through check-api) or presses the key and checks
what the user gets; it never reads an owner's internals.
