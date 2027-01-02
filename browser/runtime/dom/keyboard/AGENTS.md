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

All of them ask `dom/focus.ts` where the user is, which answers the same after a script,
a revision or a closed layer moves focus.

This file holds the keyboard policy they share. Each module's header owns its contract:
`key-reading.ts` the fields of a scope and a row and the order a key is read in,
`key-scopes.ts` how a view reports its commands, asks for one and hears a press,
`shown-keys.ts` the one reading of what each key does now, `keyboard.ts` when Leaf hears a
key.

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
reports with `KeyScopeRows`, an owner that draws nothing with `reportedKeys` or
`pageCommand`, and a widget with `withKeys` (`../../leaf.ts`). Availability comes
from state read through `get`, never from the document read as a scope is computed.

Core owns commands on the page, the chrome, navigation, comments and shared thread
state. A widget owns commands that read or change its content, reported while it is
drawn. A new place in Escape's order or among the modes takes its place in
`key-reading.ts`' `PLACES`.

Report every key whose action Leaf lists, offers through another control, or orders
against another scope. A focused control may handle its own editing and navigation
locally. A page's own code may answer a key itself, with a listener on its own element
that prevents it, though the command reference still lists Leaf's own command for it
there.

The command reference lists only what works where `?` was pressed: each key it shows
beside a command is one whose press there runs it, so a scope's commands appear once the
user is in it (`panel/page-keys/command-reference.ts`).

## Scopes and places

Leaf determines the user's current key scopes by starting at the focused element, or at
the control they last pressed where the browser gave it no focus, and walking up its DOM
ancestors: each element with `data-lf-key-scope` lists the scopes active there by
one-word names, nearest first (`key-location.ts`). So a thread rendered in the margin,
the panel or a widget inherits whatever scopes surround it. When one scope appears in
several places, such as a question whose digits work from its thread, the authored group
around the widget and a Questions row that draws its options, each of those elements
names it. One exception reaches outside the climb, from a selected tab to its panel's
question (`key-location.ts` header).

Most scopes attach `around` the DOM elements that name them; some register instead at a
slot in `PLACES` (`over`, `open`, or `page`), which no element orders. `key-reading.ts`'s
header defines the innermost-first lookup order across all scopes and explains why a
nearer scope retains a key even while its command is disabled. To give one of a focused
control's own editing keys an action (such as making Enter submit a comment field; see
`key-reading.ts`, `controlKeeps`, for the keys controls reserve), declare that command in
a scope on the control itself. A surface that captures the entire keyboard declares
`claims: "all"`.

Leaf hears a key aimed at the page's content on the document, as Effect UI does
(`keyboard.ts`, `KeyListener`): after the listeners on the focused control and on each
element around it, `body` among them, the page's included. Any key whose default is
already prevented by then stays with the handler that prevented it. A key Leaf takes
stops there, so a page's listeners in bubble on the document and the window, which stand
after Leaf's, hear only the keys Leaf leaves. One in capture hears every key first, those
typed in Leaf's fields included, and passes over a typed one only if it checks whether its
target is editable, as Leaf's fields say they are (`annotations/composing/text-field.ts`).

Leaf's keys work the same on every page, so a key on one of Leaf's own surfaces is
Leaf's before any listener of the page's outside it but one in capture. Such keys, and a
key at a control out of sight, are handed to the keyboard short of the document
(`base/field-keys.ts`, `handKey`), and one Leaf runs there reaches none of the page's
listeners in bubble.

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
  nothing else (`annotations/previews.ts`). A user in a field leaves the field first.
- Going to read in the panel, or to write, leaves the page modes and targeting modes that
  `dom/page-modes.ts` says it ends, keeping drafts and ink. A thread the panel opens as a
  send's last resort ends none; it and the surfaces opened inside a mode close before the
  mode does. Interrupts stack over what is open and give it back; arming Go-to disturbs
  nothing.
- A surface's own state, such as Threads' search, clears before the surface closes.
  Page-side selections, targets and margin rows coexist beside a view the floating
  panel opens, and focus decides which answers first.
- A comment box, a thread's card and the floating panel return the user to the control in
  a widget, such as an option or a tab, that they were on as they left the page for
  Leaf's chrome, while it is in view, so its keys go on (`readings/keys-left.ts`). The
  box and the card do so where it stands inside what they are about, or around it, as round a
  caption. With the card up beside a user on such a control, Escape puts the card away and
  leaves them there. The rules below hold where there is no such control.
- An anchored comment box returns to its element, a reply box to its thread, a find box to its panel,
  and a layer opened from the floating panel's menu to the panel. Send leaves a box for
  its thread as Escape does (`records/thread/landing.ts`).
- The floating panel, whether a view or its field, returns to where they read on the page
  (`panel/panel-nav.ts`, `leavePanel`).
- A selected destination, such as a thread, a question or a heading, steps back to the
  document through `blurToReading` (`readings/focus-return.ts`), landing beside it while it is in
  view, else on the visible block, not on the control that opened it, so Tab carries on
  from there. A thread's card about something that takes focus and carries its widget's
  keys, such as a table's row or a chart, steps back onto it while it is in view, so those
  keys go on. Page Map returns focus to whatever opened it.
- Go-to, target hints, reactions and the command reference own the keyboard while active,
  and page search while the user is in its field. Each handles its own exit. Escape
  closes a surface even if it was open before the interaction began, and closing one with
  the pointer focuses the control that reopens it.

A mode the user stands in, such as Draw mode or Go-to, says so (`mode`): the panel
names it beside a ✕ that runs its way out from any step inside it.

## Page grammar

Page scope holds commands about the page; a surface's scope holds commands about its
contents, and may reuse a page key for the same intent with a nearer destination. A
page-level letter must be useful on every page; any other control is reached by Tab,
native activation, a question's digits or Go-to hints. A lowercase letter steps a walk
forward and Shift steps it back, wrapping at either end. A walk with nothing to step
through says so in the panel (`notice`), or that its list can't be had while the server
is offline, so its letter is live on every page; `h` alone waits for a comparison. A
question's answers take its widget's digits, and they answer it wherever the
user is in the question.

An act that puts away the stop the user is on, as `r` does a thread, goes on to the next
stop of the walk they are in, and with no walk standing leaves the page where it is
(`records/walks.ts`, header).

## Touch routes

Every page-level command that has a keyboard shortcut but no direct tap or scroll
gesture must appear as a menu row in the page controls (`base/page-controls.ts`). That
row is generated from the command's `touch` field (`panel/page-keys/touch-controls.ts`),
and tapping it dispatches the command by its address just as pressing the shortcut does.
Scoped actions already have controls beside the content they act on, so their command
rows omit `touch`.

## Testing a binding

Test a changed binding inside and outside its scope and inside any native editor the
scope contains, and check that every way in has a matching way out. A test reads what a
key does from the reading (`keyReading` through check-api) or presses the key and checks
what the user gets; it never reads an owner's internals.
