# Leaf glossary

The canonical names for the page a user sees and operates. Use them in element
declarations, JavaScript, CSS, visible copy, tests, examples and references. Where an
existing name disagrees, rename it rather than adding an alias. Events, comments,
threads, replies, obligations and activity are named by their protocol references, not here.

A term gets an entry once current behavior gives it a stable identity. Name the
narrowest established kind, and use the web platform's or UI design's name where one
exists (a drawer, a focus ring, a sticky header, a full-height layout). Give familiar
terms precise Leaf-specific definitions where needed; a name need not express every
rule of the concept it names. Qualify a noun another web or Leaf concept also uses.

## Reader-facing words

Use these words in UI labels, command help, errors and prose. Protocol fields and
implementation terms keep their exact spelling where the reader needs them.

| Term | Meaning and visible use |
|---|---|
| **Page** | The document the user reads and acts on |
| **Update** | One input the user sends the agent, of any kind, or several of mixed kinds: “Updates are saved” |
| **Response** | Work owed to user input of unknown kind: “2 responses owed” |
| **Answer** | The current value of an obligation, or the response that satisfies a user update; there is no separate Answer record |
| **Reply** | A message in a conversation, including an answer or an unprompted message |
| **Delivery** | How far an update has got toward the agent: **Queued for Claude** until a harness has handed it into the agent's turn (**Delivered**, a `waiting` update a turn has `seen`), both in Leaf's italic voice. Delivered doesn't mean work has begun |
| **Queued for Claude** | An update no turn has taken in (`waiting` and not `seen`), whether or not the log has accepted it or a harness queue holds it, in Leaf's italic voice with the agent's name; past the pickup grace it reads **Still queued for Claude** |
| **Starting the agent** | On leaf.page, an update sent while the page's agent has no running container, until the server has it (a `local` send that is `launching`), in Leaf's italic voice. The agent's container starts for that update, which waits seconds; updates sent after it reach the running container |
| **On it** | The agent has explicitly started this update or to-do, or a progress message of its own stands after the update in its thread, such as a line fork's working line (state `running`); page activity alone doesn't mean it has |
| **Undo** | Taking back the user's latest update that can be taken back, leaving the user at what it changed (`records/undo.js`) |
| **Threads** | The On view's tab in Leaf's panel, listing conversations. A **thread** is one conversation; a **comment box** is the field where the user writes a comment or reply; a **draft** is the words the user has written in one and not sent, kept with what they are about, which Threads lists under **Drafts**; once the user closes its box, the margin shows a reply or edit draft as a grey dot on its thread's entry (marking a resolved thread's entry **Resolved · Draft**), a new comment's draft as an entry of its own, and the leaf a grey dot |
| **Version** | A stamped page the user can revisit: **Showing v4** in the version picker, or **Showing Draft** for the live unstamped source. Versions names the one the user last saw **v3 (last seen)** while the page has changed since |

The user is talking with the agent, and the page is where that conversation happens,
so every word a surface shows about the work is said by the agent or by Leaf, and
each speaker has one face on every surface (`base/voice.js`): the agent's words are
regular and upright, as its messages are set, and Leaf's are set in that face's italic,
as a script sets a stage direction apart from the lines. A surface sets only their size,
which ranks them among its other words. The agent says what it wrote: its status line
(“running the browser suite”), its messages and a to-do's title. Leaf also speaks in
the agent's voice where what the agent would say is reliable, because the agent's own
command shows it: **On it** once it started an update or wrote a progress line after it,
**Your turn** once it asked, **Still to do**
for an active to-do it opened, **Later** for a deferred one, **Waiting on** what it said an on-hold to-do waits on (“Waiting on
CI”), **Answered**, **Replied** or **Edited** once it did, and how it
ended a to-do of its own (**Done**, **Dropped**). Everything else is Leaf's: what it
infers from the harness or the clock, such as an update on its way (“Queued for
Claude”, “Delivered”), what became of it
(“Stopped”, “Gone quiet”, “Not answered”), a turn that stopped (“Stopped 3m ago”), a
dialog waiting in the agent's window (“Question waiting in the terminal”) or an
instruction about the agent (“Not answering —
nudge the terminal”); and whatever else it tells the user, such as a notice (“Updated
to v4”), what is new (“2 unread”, “New On Me”), a thread's state (“Resolved”), its own
state (“Lost the connection — reconnecting”) or an error. Leaf's words are a state or
a past participle, never an elided “I” (“Got it”, “Couldn't answer”, “Need your
approval”). Where the agent hasn't said what it is doing, Leaf doesn't guess its words:
a working page says “Working”, in Leaf's voice, until the agent writes a line.
Rejected: Leaf's inferences set in the agent's voice (“Got your comment”, “Working on
it”, “Got it”), which put Leaf's words in its mouth; and no words at all, which leaves
the panel's field blank.

An empty box's words are Leaf's too, since the agent didn't write them, and each ends
in an ellipsis: a comment box's (“Reply…”, “Comment…”) and a search's prompt (“Find
text…”, “Filter files…”). Words nobody says are the interface's, in its ordinary face: the
name of a control, list or thing (“On Me”, “Threads”, a thread's title, Draw mode), and
where the user stands (“3 of 11”, a time). A seat that also carries the agent's words,
as the comment field does, holds only the agent's and Leaf's: there Leaf says the names
and places too, since the interface's upright face would read as the agent's.
Neither they nor Leaf's italic words narrate the agent from outside (“Claude is
working”, “Waiting for Claude”), which puts a third party between the user and the
agent; Leaf names the agent only where the agent isn't the one acting, as in “Queued
for Claude”, and in the panel's resting line, “Claude awaits”, which the user chose
over “Ready” alone.

The agent's lines take no first person, so *me* and *my* always mean the user: **Me**
as an author, **Waiting on me** and **On Me**, **my change**, and commands such as
**Edit my last message**. Never narrate what the user saw, decided or is doing (*since
I last looked*), since Leaf can't know it. Text addressed to the agent, such as
`instructions` and event handling, uses the second person, as does the website's
prose to a visitor.

Visible copy is personal, not technical: it speaks of the user, the agent and the page,
never of the machinery between them. Say what the user did (“Moved to Done”) or what
the agent is doing, not that something was sent, logged, stored or retried. Name the
machinery only where the user must act on it, as an unreachable server asks them to keep
the tab open.

Name an update's kind where it is known: a **comment**, **reply**, **choice**
or **reaction**; in protocol text a widget's is an **action**, after its
event kind. Don't call an update a *move* or *feedback*, or an *input* as a count noun;
*input* stays as a mass noun (“waiting for input”). Only the user's input is an update:
a worker's news is a **report**, and the agent's interim thread message a **progress
message**. The **working message** is the agent's current line, shown where it was said
until an answer replaces it. Update counts don't count revisions. Where the kind is
known, say **answer** or **reply** rather than *response*; On *agent* lists a reply the
agent owes as **Reply** and a revision it owes as **Answer**. Undo keeps its name
whatever widget action it takes back.

**All pages**, a view of Leaf's panel opened from Navigate in the leaf's menu, lists
live pages on this machine. **Not on this page right now** means no agent session holds
the page, in the panel's status and on All pages' rows. **Done with this page** means
the page's work has ended.

## Pages, packages, and layers

| Term | Identity criterion |
|---|---|
| **Page directory** | The directory containing a page’s source, revisions, selected layer, data, media and event history |
| **Package** | One composable source directory of declarations and their payload. Its code runs in the page document beside every other script, so a package bounds reuse, not reach |
| **Leaf layer** | One checked composition of the packages a page selects |
| **User session** | One browser tab's temporary interaction with a page: its focus, scroll, selection and throwaway exploration |
| **In force** | An action, report, reaction or decision that no undo took back and no version note retracted; for each widget, unit and action kind, the latest one in force sets the state (`events.InForce`, `StateProjection.in_force`; the served event field is still called `stands`) |

For an authored occurrence say *Leaf element*, never *instance* alone.

## Declarations and elements

| Term | Identity criterion |
|---|---|
| **Leaf element type** | One registered `lf-*` tag |
| **Element declaration** | The registry record for one Leaf element type |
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
or an obligation (it stays ordinary English for a list item or a row of a list), or
*holder* for a compound owner.

## Authored reading structure

| Term | Identity criterion |
|---|---|
| **Page shell** | The body-level box that sizes the page after the chrome takes its space |
| **Page** | `body` less Leaf's own elements (`.lf-chrome, [data-lf-runtime]`), the root of authored content (`readings/passages.js` `pageDocument`, `inPage`) |
| **Content frame** | `body > main`, the box a page Layout arranges and its reading column when its scroll behavior is `flow` |
| **Layout** | A shipped class (`layouts.css`, the `lf-layouts` cascade layer) that arranges the box it is on: a page Layout on the content frame only, `layout-tiles` on any block |
| **Frame** | A box whose size comes from outside it, such as `main`, a root tab panel, a pane or a cell of a Layout, or any box declaring `--lf-block-frame`. It sets its children's width and trims their outer margins |
| **Text** and **surface** | How a block uses its frame's width. Text (a paragraph, list item, quote, caption, heading, or a block given the column) keeps the reading measure. Every other block is a surface and takes the width its frame allows: `wide` up to `--lf-wide`, `available` all of it |
| **Bounded block** | A block that keeps its own height and scrolls inside it (`bound`, `data-bound`), which makes it a reading region |
| **Sidebar page** | A content frame on `layout-sidebar`, as wide as the window up to a cap, with the body beside its `aside` when both fit |
| **Margin sidebar** | An `aside > .layout-track` beside a `.layout-column` body in `.layout-sidebar`: supporting material in the left margin where both fit, stacked otherwise |
| **Workspace** | A page on `main.layout-workspace`, which keeps task regions together |
| **Page views** | Top-level panels of a view holder directly in a Layout-less `main` (`page-layout.md`, "Page views"), where a panel's child holds its own page Layout. Not a panel **view** |
| **Full-height** | A workspace that exactly fills the window, where the window is large enough (`--lf-full-height: 1` on `main`); the web calls it a full-height or app-shell layout |
| **Pane** | One reading region, usually in a workspace: an optional header, exactly one body element, an optional footer |
| **Reading region** | A stable place on the page that navigation and reading-position recovery use |
| **Effective reading scroller** | The scroll container that currently scrolls one reading region |
| **Sticky header** | A sticky box of known height covering the top of its scroller, such as an `lf-diff` file header or a root `lf-tabs` strip (`extending-leaf.md`, "Reading regions, sticky headers, motion, and notices") |
| **Scroll behavior** | Whether a region's body scrolls on its own (`bounded`) or its container scrolls it (`flow`). The stylesheet decides it and the runtime reads it |

A root `lf-tabs` and an embedded `lf-tabs` are the same element type; placement changes
only how they look. Only a full-height workspace gives a pane `bounded` scroll
behavior. A compound widget may own reading regions without being a pane.

## Chrome and the Leaf panel

| Term | Identity criterion |
|---|---|
| **Chrome** | Interface the runtime draws outside authored content, rooted at `.lf-chrome` after `body` (`document-root.js`; legacy `chromeRoot` rides inside it with `display: contents`) |
| **Leaf panel** | Leaf's chrome (`panel/floating-panel.js`): one box floating at the bottom of the window. Its **row** contains the comment field and, at its end, the leaf. While a search or stance is active, the ✕ that ends it stands between them. A **folded** panel shows only the leaf in the window's corner |
| **Leaf** | The mark at the row's end, coloured by the agent's state, with the count of what waits on the user and a dot when a thread has an unread reply; a press opens the On view on the tab those marks point at: the leaf's menu while an error waits unseen there, else On Me while anything waits on the user, else Threads while a thread has news, else the menu. A press on a folded leaf unfolds the panel. `o` presses it |
| **Leaf's menu** | The On view's first tab, **Menu**: the full status over the page's other controls (`base/page-controls.js`), one line each with its shortcut. A row ending in a chevron opens its list over the menu: Navigate, Annotations, Versions. While it stands, the comment field is its search |
| **Comment field** | The panel's one box for writing: a page comment, or a reply while a thread is open. Search uses the same space with a persistent **Search page**, **Search menu** or **Search threads** label and keeps the comment draft and caret. Outside search, the empty field shows the agent's status, after where the user stands, such as an older version (**v1 of 2**, with **Open latest** at its end), a temporary notice or a walk's position in place of a placeholder; in an open thread it shows whose turn it is and a walk's position, and Reply with its key at its end while that key enters the field. While a stance such as Draw mode stands, the field takes no words and the row's mode chip names the stance in a word (**Draw**) beside its ✕. Its words read dim, and a passing notice a step brighter |
| **View** | What opens above the row and covers the page beneath it: a thread, the On view (tabs Menu, On Me, On *agent*, headed by the plan while one stands, and Threads, which ← and → move through) or All pages. Escape or a press on the page closes it |
| **Beacon** | A mark at the window's edge, with an arrowhead toward the comment box the user's keys type into, a thread card's reply or the anchored comment box, standing while a scroll has carried the box out of the window; a press brings the box back with the caret in it (`writing-beacon.js`) |

A view takes no width from the page and leaves it live. A thread about a passage opens
as a **thread card** beside its words, and in the panel where nothing on the page
draws it or once the user has moved one there with a card's **Open in panel**, which
chooses the panel for the threads after it until the panel's **Show on page** chooses
cards again. Their words say what each choice does, "Threads open in the panel" and
"Threads open beside their passages"; the choice is no mode, since it changes where a
thread opens and not what input means. A comment on selected words is written in the **anchored comment box**, which
opens beside them and becomes their thread card on Send. It also opens beside the
target focus stands on, where it **rests** beforehand, empty, wearing the key that
opens it.

## Page Map and the margin

**Page Map** is the page's inventory of every destination and action, shown two ways:
the compact **margin projection** beside the page, and the searchable **Page Map
dialog**. The margin projection has its own terms:

| Term | Identity criterion |
|---|---|
| **Rail** | The strip right of `main` where margin rows sit beside their targets, where there is room, without moving the column (`page-layout.md`, "The rail and the margin") |
| **Margin content** | Something beside the prose: annotations read its native track; CSS arranges the contents map, sidebar and notes (`page-layout.md`) |
| **Margin row** | One row tied to a target and aligned with it, placed in the `rail`, as a `pin`, or `withheld` (`groupFor` in `features/annotation-inventory.js` says which rows a target gets) |
| **Pin** | A margin row drawn over the page beside its target, used where the row can't sit in the rail (`rowPlacement`; `seatRow` in `margin-placement.js` places it) |
| **Folded pin** | A pin drawn as its options' toggle alone (`data-lf-folded`) because its full face found no room |
| **Margin lane** | The layer holding one scroller's margin rows: the root lane for the document, and one lane per bounded reading region, clipped to what that region shows |
| **Margin cluster** | The visible group attached to one target |
| **Margin contribution** | One provider's registered bundle of margin content |
| **Margin entry** | One ranked action, disclosure or status in a contribution |
| **Contributed control** | A margin entry a package adds to a target's cluster, such as a suggestion's Accept and Reject |

A row is *withheld* while no part of its target shows in its region, as inside a closed
`details` or an inactive tab; the word says nothing about whether it will appear later.

## Contents outline

`lf-toc` requests the **contents outline**, navigation built from the page's headings.
In a document's sidebar that the page narrows to it, it shows the **contents spine**
instead, which spreads the headings over the document's height. Each row's **section marks** say whether its
section holds On Me items (widget questions and anchored threads waiting on the user),
other open threads and, while the changes view is on, changes; On Me outranks threads,
and the row's link preview counts them in that order.

## Keyboard interactions

| Term | Identity criterion |
|---|---|
| **Scope** | A registered boundary where commands apply and can hide outer ones |
| **Design mode** | The `l` interaction that turns input into interface comments until the user exits |
| **Draw mode** | The `w` interaction that turns pointer input into a drawing until the user exits |
| **Annotation layer** | Everything Leaf draws over the page's content: pins, marks on commented passages, an open card, an unfolded cluster, but not the rail. `g H` toggles whether it shows |
| **Go-to sequence** | The `g` keys: Leaf paints hint codes on the current Go-to targets and goes to the one whose code the user types |
| **Target picker** | The `s` interaction that shows addressable elements and ends when the user picks one or closes it |
| **Page search** | The `/` interaction that filters or steps through text matches for a query |
| **Walk** | Stepping in order through one kind of destination: the user's On Me list (`m`), open threads and the drafts Threads lists (`t`), the changes a version comparison marks, each a run of changed blocks (`h`), a list's rows. A press steps off the stop the user is on, in its destination, and arrives at one they are only at, such as one they just left with Escape (`records/current-target.js`) |
| **Obligation** | What a widget or an agent's message waits on the user for, what an update the user handed over is owed, or a to-do the agent opened (`obligations.py`, `readObligations()`): its prompt, its answer once given, its next actor and where it stands, under an id that never changes (`widget:<id>`, `message:<message>`, `update:<event-id>`, or a to-do's own). On the page, only its source answers it, through the widget's own actions or a reply in the thread; the agent ends a thread question the user answered elsewhere by resolving its thread. A thread is never one |
| **Standing** | Where a piece of work stands, in the one vocabulary every record and surface reads (`standing.py`): whose move it is (`next_actor`), its `state` (`waiting`, `running`, `stalled`, `later`, `on_hold`, or `done`), the `reason` a state leaves out, and how a done one ended (`outcome`). An obligation, an update's delivery, a plan step, a thread and the page each say it the same way, so a status that says *waiting* names what is awaited: **waiting on me**, **waiting on Claude**, or what the agent named a to-do waiting on, never a bare *waiting* |
| **On Me** | The user's list of everything waiting on them (`queues.on_user`): the open obligations whose next actor is the user. `m` walks it. A label that leads into the list, such as **Next On Me** or **New On Me**, writes its name in title case, as **On Claude** is. A phrase about what waits on the user keeps *me* in lower case, as in **Waiting on me** and **Nothing waiting on me**, beside the agent's **Waiting on Claude**. Its By kind grouping names an obligation by the widget's word (its `aria-roledescription`, or its module's `lfWord()`) |
| **On *agent*** | The agent's list of everything waiting on it (`queues.on_agent`), named for the agent, such as **On Claude**: the obligations whose next actor is the agent and its own to-dos. Prose about no particular agent writes `On <agent>` |
| **To-do** | Work the agent owes until it ends (`todo` in the protocol) |
| **Plan** | The agent's outline of the page's work (`plan` in the protocol): headings by depth, the goals, over steps that each name a to-do or obligation, which it arranges without owning; every state in it is read from those records |
| **Tally** | `lf-tally`: how many of a region's obligations are still open and whose turn each is, “2 of 8 to answer · 1 on Claude”, with an optional Next On Me that walks the region's obligations waiting on the user |
| **Deck** | `lf-deck`: cards worked through one at a time, each holding its own obligations. An answered card moves to the next waiting card by itself; **Back** and **Next** step in authored order alongside clickable progress pips and **Summary** |
| **Resend** | An update a harness handed back to the user to send again: its obligation stays in On Me, next actor the user, until they do |
| **Done items** | The items that left either list, under a Done heading at the foot of the On view; resolved threads stand likewise under Resolved at the foot of Threads, folded to that heading until the user opens it. A widget may also call its own submit control Done, as a multiple-choice `lf-options` does |
| **Navigation step** | One move to a destination, such as a thread's passage, an obligation, or the element a followed fragment link names. It clears any surface hiding the destination, then stays put if the user already sees it, or moves and adds a history entry (`records/history.js`) |
| **Current location** | The destination the user is at, directly or through a control inside it: a thread on the page or in the panel, an obligation, or authored page content. A panel thread's title and its messages are one destination; chrome controls, margin rows, comment notes and contents links are not destinations |
| **Current target** | The addressable element the user is at, whether focus is on the element, inside it, on its margin cluster, on a note it names on the details shelf, or on the thread card showing its threads (`records/current-target.js`) |
| **Floor** | The place in a layer where the user is at nothing: the page's body, or an open view of Leaf's panel as a whole |
| **Unwind** | What one Escape closes: the innermost open step, decided by what is open now (`browser/runtime/dom/keyboard/AGENTS.md`, "Escape"). It lands the user on the parent of what it closed |
| **Landing** | Where a step leaves the user. Closing a box lands on its container, leaving a destination lands on the layer's floor, and closing a surface lands on the document block the user was reading |
| **Layer stack** | Leaf's ordered record of the popovers and modal dialogs open over the page (`dom/layer-stack.js`); an open view of Leaf's panel sits beneath it without being an entry |
| **Focus ring** | The one ring on whatever takes the user's next press: a focused control, a bounded decision, an obligation the user is at. It shows the current location as well as DOM focus (`--lf-focus-ring` in `styles/tokens.css`) |
| **Key badge** | A keycap-shaped label for a binding or a hint code |
| **Binding badge** | A key badge showing a command's current binding |
| **Preview** | What pointing at a mark, control or value reads, standing beside it over the page: its whole word, the keys that press it, and what pressing it opens or the fact it stands for, never words the face already shows. A resting pointer, Tab and a held finger read it, and `K` reads it wherever a command left focus, or where the caret stands inside focus (`annotations/preview.js`); the card a press opens beside a thread's words is its thread card, not a preview |

Design mode, Draw mode and Comparison mode (Changes) are persistent *page modes* lasting
until an explicit exit; Target picker, Page search and Area capture are one-shot targeting
modes sharing the same active slot (`browser/runtime/dom/page-modes.js`), with targeting
modes able to nest inside Design mode. `g H` toggles what the page shows without changing
what input means. Commands have stable dotted ids.

An *invoker command* is HTML's request from a button to another element
(`commandfor`, `command="--seek"`), which one widget sends another; a bare *command* is
always a keyboard command.

A *binding* is one key a scope's row declares for a command; code, the register and
package authors use this word. A *shortcut* is the whole key sequence a user
presses, prefix included (`g d`), and the only word visible text uses. A *keyboard
route* is any keyboard path to an action, including Tab to a native control. A row's
`routes` are its extra keyed meanings, each with its own id and binding.

The **command reference** is the keyboard help: the searchable catalog of all
commands, including pointer and platform ones with no key, opened by `?` or Keyboard
shortcuts in the leaf's menu.

## Related terms

The current location may be a target reached through its margin cluster, thread card
or note on the details shelf, while DOM focus is on one node. Say *focus* when naming
that browser state and *current location* for the destination it represents. An event
not taken back is *in force*, the latest value is *current*, and work still owed is
*open*.

These distinctions clarify related terms:

- **Landing** and **Floor**, not *focus restoration*, which names neither where a step
  leaves the user nor the place that holds nothing.
- **Unwind**, not *dismiss*: one Escape can close a selection or a filter as well as a
  surface, and only surfaces are dismissed.
- **Walk**: stepping through one kind of destination, as a DOM `TreeWalker` does;
  roving focus moves only within one widget.
- **Frame**, **Text** and **surface**: CSS's *containing block* names a box that sizes
  its children, and `margin-trim` the trimming of their edge margins; a frame does
  both.
- **Rail**: a *gutter* is a code editor's line-number strip, and Material's
  *navigation rail* holds destinations, not notes.
- **Details shelf**: the one chrome container for the notes an element names through
  `aria-details`; ARIA names the relation, not a place to keep the notes.
- **Layer stack**: Leaf's record of the popovers and dialogs in the platform's *top
  layer*, which the platform keeps but doesn't expose.
- **Key badge**: it carries hint codes as well as bindings, so *keycap* would misname
  half its uses.
- **Tally**: a *progress indicator* draws completion as a bar or ring, and a *counter*
  counts anything; a tally counts a region's open obligations against their total and leads to the next.

**Pin**, **Toolbar** and **Picker** keep their ordinary UI meanings. Qualify **picker**
(the target picker, the version picker) where the reaction picker could be meant.
