# Leaf glossary: the page

The glossary's terms for the page itself: its declarations and elements, reading
structure, chrome, margin, contents outline and keyboard. `glossary.md` holds the rest
of the register and says how a term earns an entry and how a rename starts from its
row.

## Declarations and elements

| Term | Identity criterion |
|---|---|
| **Leaf element type** | One registered `lf-*` tag |
| **Element declaration** | The registry entry for one Leaf element type |
| **Element** | One authored HTML occurrence; a **Leaf element** uses a registered `lf-*` tag |
| **Widget** | A complete user-facing page feature, such as a chart, choice control or board. Leaf widgets are authored as Leaf elements |
| **Component** | A reusable implementation building block, such as a widget’s legend or an internal control. Use *widget* for the complete page feature and *element* for its authored HTML |
| **Compound owner** | A Leaf element whose body holds declared direct members |
| **Compound member** | A Leaf element whose declaration names the owner types that may hold it directly (`owners`) |
| **Structural element** | A Leaf element with a declared role in reading structure (`reading-role`) |
| **Addressable element** | An authored element with an id that a user can target |

An element declaration keeps independent properties in separate keys, which the
registry's `$keys` defines; a fact such as `verbs` declares a capability, not an
element family.

Don't say *widget entry* for an element declaration, *item* for an addressable element
(it stays ordinary English for a list item or a row of a list), or *holder* for a
compound owner.

For a playground's controls and previews, use the names in
`packages/playground/instructions/author.md` ("What the reader is deciding").

## Authored reading structure

| Term | Identity criterion |
|---|---|
| **Page shell** | The body-level box that sizes the page after the chrome takes its space |
| **Page content** | `body` less Leaf's own elements (`.lf-chrome, [data-lf-runtime]`), the root of authored content (`readings/passages.js` `pageDocument`, `inPage`) |
| **Layout** | A shipped class (`layouts.css`, the `lf-layouts` cascade layer) that arranges the box it is on: `layout-column` or `layout-workspace` |
| **Layout box** | A box carrying a page Layout: `main`, a child of a Layout-less `main`, or a page view's child (`data-lf-layout-box`). `layoutBox()` in `readings/passages.js` returns the one shown. The Layout-free box holding one, where there is one, is its **Layout shell** (`data-lf-layout-shell`), a size container |
| **Frame** | A box whose size comes from outside it, such as `main`, a root tab panel, a pane or a cell of a Layout, or any box declaring `--lf-block-frame`. It sets its children's width and trims their outer margins |
| **Text** and **spatial block** | How a block uses its frame's width. Text (a paragraph, list item, quote, caption, heading, or a block given the column) keeps the reading measure. Every other block is a spatial block and takes the width its frame allows: `wide` up to `--lf-wide`, `available` all of it |
| **Flow** | A box whose blocks stand in the column's flow and share its room: a `section`, `article`, `details` or `figure` with no Layout or width of its own, or a widget that declares `flow` (`data-lf-flow`, `layouts.css`) |
| **Bounded block** | A block that keeps its own height and scrolls inside it (`bound`, `data-bound`), which makes it a reading region |
| **Workspace** | A page on `main.layout-workspace`, which keeps task regions together |
| **View holder** | An element that shows one of its direct members at a time (`views` in its registry entry), such as `lf-tabs` |
| **Page views** | Top-level panels of a view holder directly in a Layout-less `main` (`page-layout.md`, "Page views"), where a panel's child holds its own page Layout. Not a panel **view** |
| **Full-height** | A workspace that exactly fills the window, where the window is large enough (`--lf-full-height: 1` on `main`); the web calls it a full-height or app-shell layout |
| **Pane** | One reading region, usually in a workspace: an optional header, exactly one body element, an optional footer |
| **Reading region** | A stable place on the page that navigation and reading-position recovery use |
| **Effective reading scroller** | The scroll container that currently scrolls one reading region |
| **Sticky header** | A sticky box of known height covering the top of its scroller, such as an `lf-diff` file header or a root `lf-tabs` strip (`extending-leaf.md`, "Reading regions, sticky headers, motion, and notices") |
| **Scroll behavior** | Whether a region's body scrolls on its own (`bounded`) or its container scrolls it (`flow`). The stylesheet decides it and the runtime reads it |

A root `lf-tabs` and an embedded `lf-tabs` are the same element type; placement changes
only how they look. Only a full-height workspace gives a pane `bounded` scroll behavior.
A compound widget may own reading regions without being a pane. Don't say *content
frame* for a Layout box, *surface* for a spatial block, or *view set* or *tab set* for a
view holder.

## Chrome and the floating panel

| Term | Identity criterion |
|---|---|
| **Chrome** | Interface the runtime draws outside authored content, rooted at `.lf-chrome`, last in `body` (`document-root.js`) |
| **Surface** | One of Leaf's own boxes for the user to read or write in, over or inside the page, such as a view, a thread card, a preview or a comment box; each is marked as Leaf's (`.lf-chrome, [data-lf-runtime]`) |
| **Floating panel** | Leaf's chrome (`panel/floating-panel.js`): one box floating at the bottom of the window. Its **row** contains the panel's comment field and, at its end, the Leaf icon. When a search or mode is active, the ✕ button that exits it sits between them. A **folded** panel shows only the Leaf icon in the window's corner |
| **Leaf icon** | The control that opens the floating panel's views, at the row's end or in the page's `<lf-leaf-icon>`: Leaf's mark coloured by the agent's state, together with its count of items waiting on the user and its dots for an unread reply and an unseen error, as an app icon includes its badge. Pressing it opens the On view to the matching tab in priority order: Menu if an error is unseen there, then On Me if anything waits on the user, then Threads if a thread has unread activity, otherwise Menu. Pressing it on a folded panel unfolds the panel. `o` presses it |
| **Leaf menu** | The On view's first tab, **Menu**, which the Leaf icon's label also calls Menu: the full status above the page's other controls (`base/page-controls.js`), one line each, with its shortcut where that key runs from where focus stands. A row ending in a chevron opens its submenu over the menu: Navigate, Annotations, Versions. While a submenu is open, the comment field searches it |
| **Comment box** | The box where the user writes a comment, reply or rewrite, wherever it stands: beside a passage, in a thread, or in the floating panel's row |
| **Comment field** | The editor in every comment box, with its frame, shelf and Send (`CommentField`, `records/comment-field.js`) |
| **Panel's comment field** | The comment field in the floating panel's row, used for a page comment or for a reply when a thread is open. Search reuses the same box with a persistent **Search page**, **Search menu**, or **Search threads** label while keeping the comment draft and caret. Outside search, the empty field shows the agent's status after where the user stands — such as an older version (**v1 of 2**, with **Open latest** at its end), a temporary notice, or a walk's position — in place of a placeholder. In an open thread it shows whose turn it is, a walk's position, and `Reply` with its shortcut at the end when that key enters the field. While a mode such as Draw mode is active, the field accepts no text and a mode chip names the mode in one word (**Draw**) beside its ✕ button. Resting status text is dim; a temporary notice is one step brighter |
| **View** | What opens above the row and covers the page beneath it: a thread, the On view (tabs Menu, On Me, On *agent* — headed by the plan when one exists — and Threads, navigated with ← and →), or Versions. Escape or clicking the page closes it |
| **Beacon** | A mark at the window's edge, with an arrowhead pointing toward the active comment box (a thread card's reply box or the anchored comment box) when scrolling moves it out of view; pressing it scrolls back to the box with the caret in it (`annotation-overlay/writing-beacon.js`) |

A view doesn't take width from the page and leaves the page interactive. A thread about
a passage opens as a **thread card** beside its words, or in the panel when nothing on
the page draws the target or after the user moves a thread there with a card's **Open in
panel**. Choosing **Open in panel** sets the panel as the default for later threads
until **Show on page** switches back to cards. Their confirmation notices say “Threads
open in the panel” and “Threads open beside their passages”; this preference is not a
mode, because it changes only where threads open and not what input means. A comment on
selected words is written in the **anchored comment box**, which opens beside them and
becomes their thread card on Send. It also opens beside the focused target, where it
**rests** beforehand, empty, showing the shortcut that opens it. Code in the anchored
comment box's own modules may shorten its name to *box* (`showBox`, `boxAnchor`).

The Leaf icon and the **tab icon**, the browser tab's favicon (`panel/page-status.ts`),
both wear **Leaf's mark**, the drawing in `browser/icon.svg`; say *mark* where text means
the drawing rather than either icon. **Leaf's icons** are the glyphs controls draw
(`lib/icon-paths.ts`), among them the mark as `leaf`. Identifiers may shorten the Leaf
icon's name to *leaf* (`.lf-fp-leaf`, `leafOpens`).

Don't say *Leaf panel* for the floating panel, *Page menu* or *the leaf's menu* for the
Leaf menu, *the leaf*, *leaf button*, *leaf logo* or *trigger* for the Leaf icon, or
*composer*, *bar*, *comment bar*, *response bar*, *floating bar*, *action bar*, *fab* or
`lf-fab-bar` for a comment box.

## The margin and Page Map

The **annotation inventory** (`features/annotation-inventory.js`) holds the page's
annotations and contributed actions, each with the element it is about. Two views read
it: the compact **margin projection** beside the page, and the searchable **Page Map**
dialog. The margin projection has its own terms:

| Term | Identity criterion |
|---|---|
| **Rail** | The strip right of `main` where margin rows sit beside their targets, where there is room, without moving the column (`page-layout.md`, "The rail and the margin") |
| **Margin content** | Something beside the prose: annotations read its native track; CSS arranges the reading map and notes (`page-layout.md`; `page-margins-and-layers.md`, "Margin notes and sticky asides") |
| **Margin row** | A row of entries tied to a target, or to a passage or part in it, and aligned with it, placed in the `rail`, as a `pin`, or `withheld` (`groupFor` in `features/annotation-inventory.js` says which rows a target gets) |
| **Marker** | The dot that leads a margin row and shows its primary reading or status (`.lf-margin-marker`) |
| **Pin** | A margin row drawn over the page beside its target when the row can't sit in the rail (`rowPlacement`; `seatRow` in `margin-placement.js` places it) |
| **Folded pin** | A pin collapsed to its options toggle alone (`data-lf-folded`) because the full row doesn't fit |
| **Margin lane** | The layer holding one scroller's margin rows: the root lane for the document, and one lane per bounded reading region, clipped to what that region shows |
| **Margin contribution** | One provider's registered bundle of margin content |
| **Margin entry** | One ranked action, disclosure or status in a contribution |
| **Contributed control** | A margin entry a package adds to a target's margin row, such as a suggestion's Accept and Reject |
| **Margin bars** | Bars beside blocks: the at-work bar where the agent is working, and the change bar on a block changed since the comparison's base (`features/margin-bars.js`) |

A row is *withheld* while no part of its target is visible in its region (for example,
inside a closed `<details>` or an inactive tab); being withheld doesn't imply whether
the row will appear later. Don't say *margin cluster* or *margin entry* (`MarginEntry`)
for a margin row (`MarginRow` in `features/margin-model.js`), or *Page Map* for the
annotation inventory.

## Contents outline

`lf-toc` requests the **contents outline**, navigation built from the page's headings.
In a reading column with room in its start margin, under a mouse, it shows the **reading
map** instead, which places each section's marker on a spine spread over the document's
height; elsewhere it is a disclosure. Each row's **section marks** say whether its
section holds On Me items (widget questions and anchored threads waiting on the user),
other open threads and, while the changes view is on, changes; On Me outranks threads,
and the row's tooltip counts them in that order.

## Keyboard interactions

| Term | Identity criterion |
|---|---|
| **Key scope** | Commands an owner reports together, active around the elements whose `data-lf-key-scope` names it or at a place in the lookup order (`over`, `open`, `page`); a nearer scope can hide an outer one's keys (`dom/keyboard/key-reading.js`) |
| **Design mode** | The `l` interaction that turns input into design comments (`about: "design"`) until the user exits |
| **Draw mode** | The `w` interaction that turns pointer input into a drawing until the user exits |
| **Annotation layer** | Everything Leaf draws over the page's content: pins, marks on commented passages, an open card, an unfolded margin row, but not the rail. `g H` toggles whether it shows |
| **Go-to sequence** | The `g` keys: Leaf paints hint codes on the current Go-to targets and goes to the one whose code the user types |
| **Select mode** | The `s` interaction that shows addressable elements and ends when the user picks one or closes it |
| **Page search** | The `/` interaction that filters or steps through text matches for a query |
| **Walk** | Stepping in order through one kind of destination: the user's On Me list (`m`), open threads and the drafts Threads lists (`t`), the runs of changed blocks in a version comparison (`h`), or a list's rows. Pressing the key advances past a stop the user is already inside, and lands on a stop they are only positioned on, such as one they just left with Escape (`records/current-target.js`) |
| **Tally** | `lf-tally`: how many of a region's questions each side has left to answer, “2 left to answer · 1 on Claude”, with an optional Next On Me that walks the region's questions waiting on the user |
| **Deck** | `lf-deck`: cards worked through one at a time, each holding its own questions. An answered card moves to the next waiting card by itself; **Back** and **Next** step in authored order alongside clickable progress pips and **Summary** |
| **Travel** | One move to a place on the page, such as a thread's passage, a question, or the element a followed fragment link names: it opens what hides the place, scrolls to it, focuses it, and records the departure in history (`features/anchor-travel.js`) |
| **Arrival** | Where travel lands the user, with the focus, caret and selection they get there and how each scroller moves to show it (`dom/arrival-plan.js`) |
| **Navigation step** | The history entry a route adds once it lands, where it adds one (`records/history.js`) |
| **Current location** | The destination the user is at, directly or through a control inside it: a thread on the page or in the panel, a question, or authored page content. A panel thread's title and its messages are one destination; chrome controls, margin rows, comment notes and contents links are not destinations |
| **Current target** | The addressable element the user is at, whether focus is on the element, inside it, on its margin row, on a note it names on the details shelf, or on the thread card showing its threads (`records/current-target.js`) |
| **Escape step** | What one Escape closes: one step of the current interaction, decided by what is open now (`browser/runtime/dom/keyboard/AGENTS.md`, "Escape") |
| **Landing** | Where a step leaves the user: on the parent of what it closed. Closing a box lands on its container, letting go of a destination lands beside it while it is in view, else on the visible block, and closing a surface lands on the document block the user was reading |
| **Layer stack** | Leaf's ordered record of the popovers and modal dialogs open over the page (`dom/layer-stack.js`); an open view of the floating panel sits beneath it without being an entry |
| **Focus ring** | The one ring on whatever takes the user's next press: a focused control, a bounded decision, a question the user is at. It shows the current location as well as DOM focus (`--lf-focus-ring` in `styles/tokens.css`) |
| **Focus tiers** | The four cues that show where the user is and what relates to it, each in its own channel: **Here**, the focus ring; **About this**, open brackets round referenced boxes; **Chosen**, state drawn inside a box; **Elsewhere**, margin bars (`styles/tokens.css`, `components/element-marks.css`) |
| **Key badge** | A keycap-shaped label for a binding or a hint code |
| **Binding badge** | A key badge showing a command's current binding |
| **Tooltip** | The floating label shown beside a control or value when resting the pointer on it or Tabbing onto a control: its name, its shortcut keys, and the fact it represents, never repeating text the control already shows (`lib/tooltip.js`) |
| **Preview** | The card opened by hovering an in-page link or commented words, or by Tab-focusing an in-page link (`annotations/previews.js`): shows the link's target or the passage's threads. Clicking commented words opens a thread card, not a preview |
| **Image viewer** | The dialog that shows an image from a message or draft at full size, with its details (`records/media.js`) |

A **mode** changes what the user's input means until they leave it, and the panel's mode
chip names the active one in a word beside its ✕ (**Draw**, **Go to**). Design mode,
Draw mode and **Changes**, the version comparison, last until an explicit exit; Select
mode, Page search and **Capture area** are one-shot targeting modes. Page modes share
one active slot (`browser/runtime/dom/page-modes.js`), and a targeting mode can nest
inside Design mode. `g H` toggles what the page shows without changing what input means.
Commands have stable dotted ids. Don't say *stance* for a mode, *target picker* for
Select mode, *area capture* or *Comparison mode* for Capture area or Changes, *interface
comment* for a design comment, *image preview* for the Image viewer, *unwind* for an
Escape step, or *floor* for where a step lands.

An *invoker command* is HTML's request from a button to another element
(`commandfor`, `command="--seek"`), which one widget sends another; a bare *command* is
always a keyboard command.

A *binding* is one key a key scope's row declares for a command; code, the key register
and package authors use this word. A *shortcut* is the whole key sequence a user
presses, prefix included (`g d`), and the only word visible text uses. A *keyboard
route* is any keyboard path to an action, including Tab to a native control. A row's
`routes` are its extra keyed meanings, each with its own id and binding.

The **command reference** is the keyboard help: the searchable catalog of the
commands that work where it was opened, including pointer and platform ones with no
key, opened by `?` or Keyboard shortcuts in the Leaf menu.

## Related terms

The current location may be a target reached through its margin row, thread card or
note on the details shelf, while DOM focus is on one node. Say *focus* when naming
that browser state and *current location* for the destination it represents. An event
not taken back is *in force*, the latest value is *current*, and work still owed is
*open*.

These distinctions clarify related terms:

- **Landing**, not *focus restoration*, which doesn't name where a step leaves the user.
- **Escape step**, not *dismiss*: one Escape can close a selection or a filter as well
  as a surface, and only surfaces are dismissed.
- **Walk**: stepping through one kind of destination, as a DOM `TreeWalker` does;
  roving focus moves only within one widget.
- **Frame**, **text** and **spatial block**: CSS's *containing block* names a box that
  sizes its children, and `margin-trim` the trimming of their edge margins; a frame
  does both.
- **Rail**: a *gutter* is a code editor's line-number strip, and Material's
  *navigation rail* holds destinations, not notes.
- **Details shelf**: the one chrome container for the notes an element names through
  `aria-details`; ARIA names the relation, not a place to keep the notes.
- **Layer stack**: Leaf's record of the popovers and dialogs in the platform's *top
  layer*, which the platform keeps but doesn't expose.
- **Key badge**: it carries hint codes as well as bindings, so *keycap* would misname
  half its uses.
- **Tally**: a *progress indicator* draws completion as a bar or ring, and a *counter*
  counts anything; a tally counts what each side has left to answer in a region, names
  no total, and leads to the next.

**Pin**, **Toolbar** and **Picker** keep their ordinary UI meanings. Qualify **picker**
(the version picker, the reaction picker) where another picker could be meant.
