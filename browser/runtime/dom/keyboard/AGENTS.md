# Keyboard runtime

The keyboard's modules stand in three directories of the runtime, each importing only
the ones listed before it:

- `dom/keyboard/`, this one: the register, its dispatch, and the keys a control names.
- `readings/key-badges/`: the hint codes and binding badges painted on the page, and
  where they stand.
- `panel/page-keys/`: the keys the page itself answers, such as a link's or a
  disclosure's, and the modules that join the register to the page's other features:
  the key listener, Go-to, the command reference, the status context and the touch rows.

This file holds the keyboard policy they share. Each module's header owns its contract:
`bindings.js` the fields of a command row, `dispatch.js` which scope answers a press.

## Ownership

A command is one capability, owned by the layer that implements its result; a binding is
a key that invokes it; a scope says where the binding applies. Dispatch, the floating
panel's menu rows, the command reference, tooltips, announcements and
`aria-keyshortcuts` all read one register, so a capability is registered once and every
presentation derives from its row. A visible control names an existing command rather
than copying its callback.

Core owns commands on the page, the chrome, navigation, comments and shared thread
state. A widget owns commands that read or change its content, and its scopes join the
register only while it exists (`scopes.js` says how each declares one). A new scope,
page command or Escape step takes its place in `register.js`'s `STACK`,
`PAGE_COMMANDS` or `RUNG_LADDER`.

Every key in Leaf's runtime and its packages' widgets is declared
(`test_the_register_is_the_only_way_a_key_enters_the_runtime`), except a key an Effect
UI view answers on its own element in that element's `keydown` handler, as Effect UI's
guides do. The command reference's rows answer ↑, ↓ and `?` that way. Such a key is no
command, so nothing lists it. A Leaf field takes no such handler: Leaf reads a key
typed into one of its fields at the field (`base/field-keys.js`), after the view's
handler has run, so a field's keys stand in the register (`standKeys`). A page's own
code may answer a key itself, with a listener on its own element that prevents it.
That key works while focus is in the element, but gets none of what a declared row
gets, and the command reference still lists Leaf's own command for it there.

The command reference lists only what works where `?` was pressed: the rows of the
scopes the user stands in there, innermost first, so a scope's commands appear once the
user is in it (`panel/page-keys/command-reference.js`).

## Scope resolution

A press goes to scopes from the focused element outward, ending at the page and then the
browser. A scope owns every binding it declares while the user is in it, so a press
whose command is unavailable reaches no other Leaf command. A focused text field or
select keeps characters, composition, Enter, caret movement and deletion, a native
control keeps its activation press, and a widget whose ARIA pattern types ahead, such as
a menu, a tree or a list of options, keeps the letters and digits typed in it: each
ahead of the widget scopes around it and the page scopes `STACK` places after
`ELEMENTS` (`dispatch.js`, `text-entry.js`). So a binding that gives one of a control's
editing keys an action of its own, such as Enter submitting a search, stands in a scope
on the control, and a surface that takes the whole keyboard declares its navigation in a
page scope placed before `ELEMENTS`.

Leaf reads most keys on the root element: after the listeners on the focused control and
on each element around it, the page's among them, and before the page's listeners on the
document and the window, which hear only a key Leaf leaves. Any key whose default is
already prevented by then stays with the handler that prevented it.
`panel/page-keys/controller.js` says which keys Leaf reads elsewhere, including a key
aimed at `body` itself and the key that lets go of a control the user has scrolled out of
sight, and `base/field-keys.js` how a key typed into one of Leaf's fields stops there.

## Escape

Escape closes one step of the current interaction and lands the user on that step's
parent. Both depend on what is open now, never on the route that opened it. The focused
control's own step comes first, then steps inside the focused surface, then the surface,
then steps outside it; `STACK` and `RUNG_LADDER` order siblings, and native modals and
popovers keep the browser's order. A close request, such as Android's back gesture,
takes the same step (`close-requests.js`).

- The document is the base. In a live sample, one more Escape returns focus to the
  containing page.
- A preview standing over the page is the first step: Escape puts it away and does
  nothing else (`annotations/preview.js`).
- Page modes and targeting modes share one slot (`dom/page-modes.js`). Opening a
  reading or writing surface leaves them, keeping drafts and ink, except a thread the
  panel opens as a send's last resort, which keeps the mode; it and the surfaces opened
  inside a mode close before the mode does. Interrupts stack over what is open and give
  it back; arming Go-to disturbs nothing.
- A surface's own state, such as Threads' search, clears before the surface closes.
  Page-side selections, targets and margin clusters coexist beside a view the floating
  panel opens, and focus decides which answers first.
- A composer returns to its element, a reply box to its thread, a find box to its panel,
  and a layer opened from the floating panel's menu to the panel. Send leaves a box for
  its thread as Escape does (`records/thread/landing.js`).
- A selected destination, such as a thread, an obligation or a heading, steps back to the
  document through `letGo` (`dom/focus-layers.js`), landing beside it while it is in
  view, else on the visible block, not on the control that opened it, so Tab carries on
  from there. Page Map returns focus to whatever opened it.
- Go-to, target hints, page search, reactions and the command reference own the keyboard
  while active and handle their own exit. Escape closes a surface even if it was open
  before the interaction began, and closing one with the pointer focuses the control
  that reopens it.

## Page grammar

Page scope holds commands about the page; a surface's scope holds commands about its
contents, and may reuse a page key for the same intent with a nearer destination. A
page-level letter must be useful on every page; any other control is reached by Tab,
native activation, obligation digits or Go-to hints. A lowercase letter steps a walk
forward and Shift steps it back, wrapping at either end. A walk with nothing to step
through says so in the panel (`notice`), or that its list can't be had while the server
is offline, so its letter is live on every page. While the user is on an obligation, or
its margin or thread representative, core forwards only the widget's declared
`contextKeys`, and widgets assign their own `1`–`9`.

## Touch routes

Every page capability a key reaches but no direct gesture does has a row among the
page's controls (`base/page-controls.js`), built from the same command row
(`panel/page-keys/touch-controls.js`). Actions within a scope have controls beside the
content they act on, so a page-scope row that runs a press declares `touch: false`,
meaning a finger reaches the result directly, or is the `exit` of a stance, as
`register.js` checks; the panel offers the innermost stance's exit as its ✕
(`panel/floating-panel.js`). Words owe a finger the same reach as a pointer (`browser/AGENTS.md`, "Pointing reads; pressing
acts").

## Testing a binding

Test a changed binding inside and outside its scope and inside any native editor the
scope contains, and check that every way in has a matching way out across the register.
