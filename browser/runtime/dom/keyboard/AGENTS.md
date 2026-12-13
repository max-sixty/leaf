# Keyboard runtime

The keyboard's modules stand in three directories of the runtime, each importing only
the ones listed before it:

- `dom/keyboard/`, this one: the reading of what each key does where the user is, the
  listener that hears a key, and how an owner reports its commands and hears a press.
- `readings/key-badges/`: the hint codes and key chips painted over the page, and where
  they stand.
- `panel/page-keys/`: the keys the page itself answers, such as a link's or a
  disclosure's, and the features built on the reading: Go-to, the command reference, the
  status context and the touch rows.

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
leaf's menu rows and `aria-keyshortcuts` all read one reading of those reports, so a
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

Where the user is comes from the focused element and one climb through the elements
around it: each element that carries `data-lf-key-scope` names the scopes the user is in
there, the nearer first (`key-location.ts`). So a thread drawn in the margin, the panel
or a widget stands where the document puts it, and a focus move tells no scope anything
but those it enters and leaves. A scope that stands for something shown in several
places, such as a question whose digits answer it from its thread, its card on On Me and
the author's group around the widget, is named by each of those places.

A scope stands `around` the elements that name it. A few stand at a place in `PLACES`
instead, which no element orders: a layer `over` whatever the user is in, such as a
preview or Go-to; a surface `open` beside them, whose Escape closes it from anywhere; and
the `page`, which answers wherever the user is. A key is read innermost first: what
stands over the user, the scope on the focused element, the keys the focused control
keeps for itself, the scopes around it, then the page. A nearer scope keeps a key it
declares even while its command can't run, so a letter never changes its meaning to an
outer command's as a control disables. A focused text field or select keeps characters,
composition, Enter, caret movement and deletion, a native control keeps its activation
press, and a widget whose ARIA pattern types ahead keeps the letters and digits typed in
it (`text-entry.ts`). So a row that gives one of a control's editing keys an action of
its own, such as Enter sending a box, stands in a scope on the control itself, and a
surface that takes the whole keyboard claims every key (`claims: "all"`).

Leaf hears most keys on the root element: after the listeners on the focused control and
on each element around it, the page's among them, and before the page's listeners on the
document and the window, which hear only a key Leaf leaves. Any key whose default is
already prevented by then stays with the handler that prevented it.
`panel/page-keys/controller.ts` says which keys Leaf hears elsewhere, and
`base/field-keys.ts` how a key typed into one of Leaf's fields stops there.

## Escape

Escape closes one step of the current interaction and lands the user on that step's
parent. Both depend on what is open now, never on the route that opened it. There is one
order of what closes next (`key-reading.ts`): what stands over the user, then the focused
control's own step, then steps inside the surface the user is in, then the surface,
then the surfaces open beside it and the page's own steps, in the order of `PLACES`.
Native modals and popovers keep the browser's order, and a layer over the user outside a
modal they are in takes no Escape from inside it. The platform's close request, such as
Android's back gesture, takes the same step (`keyboard.ts`, `CloseRequests`), and the
last step, letting go of a control of the page's, waits until the page's own listeners
have had the key, so a popup open on that control closes first.

- The document is the base. In a live sample, one more Escape returns focus to the
  containing page.
- A preview standing over the page is the first step: Escape puts it away and does
  nothing else (`annotations/previews.ts`).
- Page modes and targeting modes share one slot (`dom/page-modes.ts`). Opening a
  reading or writing surface leaves them, keeping drafts and ink, except a thread the
  panel opens as a send's last resort, which keeps the mode; it and the surfaces opened
  inside a mode close before the mode does. Interrupts stack over what is open and give
  it back; arming Go-to disturbs nothing.
- A surface's own state, such as Threads' search, clears before the surface closes.
  Page-side selections, targets and margin clusters coexist beside a view the floating
  panel opens, and focus decides which answers first.
- A composer returns to its element, a reply box to its thread, a find box to its panel,
  and a layer opened from the floating panel's menu to the panel. Send leaves a box for
  its thread as Escape does (`records/thread/landing.ts`).
- A selected destination, such as a thread, an obligation or a heading, steps back to the
  document through `letGo` (`dom/focus-layers.ts`), landing beside it while it is in
  view, else on the visible block, not on the control that opened it, so Tab carries on
  from there. Page Map returns focus to whatever opened it.
- Go-to, target hints, page search, reactions and the command reference own the keyboard
  while active and handle their own exit. Escape closes a surface even if it was open
  before the interaction began, and closing one with the pointer focuses the control
  that reopens it.

A mode the user stands in, such as Draw mode or Go-to, says so (`stance`): the panel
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

Every page capability a key reaches but no direct gesture does has a row among the
page's controls (`base/page-controls.ts`), from the row's `touch` words
(`panel/page-keys/touch-controls.ts`), and a press there asks for the command by its
address as its key does. Actions within a scope have controls beside the content they
act on, so their rows carry no `touch`. The panel offers the innermost stance's way out
as its ✕ (`panel/floating-panel.ts`). Words owe a finger the same reach as a pointer
(`browser/AGENTS.md`, "Pointing reads; pressing acts").

## Testing a binding

Test a changed binding inside and outside its scope and inside any native editor the
scope contains, and check that every way in has a matching way out. A test reads what a
key does from the reading (`keyReading` through check-api) or presses the key and checks
what the user gets; it never reads an owner's internals.
