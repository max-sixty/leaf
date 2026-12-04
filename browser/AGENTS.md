# The page in the browser

This file holds the browser rules that span `browser/` and `packages/`: how pages look
and move, styles and layouts, widget rules, render gates and Effect UI renderers.
Runtime-internal ownership, owner tables, startup and runtime build checks live in
`runtime/AGENTS.md` (which also covers `leaf.js`). Each module's header owns its local
contract, the contracts modules and packages build on are in
`../skills/leaf/references/extending-leaf.md`, and
the rules shared with Python are in root `AGENTS.md`, "Cross-runtime invariants".

Stylesheets need no build: page composition and the serving runtime place each file a
sheet `@import`s where the import stands (`stylesheet` in `src/leaf/source/layer.py`).

## Contents

- [Leaf's interface](#leafs-interface)
  - [The page holds still under the user's aim](#the-page-holds-still-under-the-users-aim)
  - [Typed words survive](#typed-words-survive)
  - [A gesture shows its result at once](#a-gesture-shows-its-result-at-once)
  - [Controls are few and quiet](#controls-are-few-and-quiet)
  - [Pointing reads; pressing acts](#pointing-reads-pressing-acts)
  - [Visual treatment carries meaning](#visual-treatment-carries-meaning)
  - [Motion is brief and keeps the user oriented](#motion-is-brief-and-keeps-the-user-oriented)
  - [A region that must scroll behaves like the document](#a-region-that-must-scroll-behaves-like-the-document)
- [Styles and layouts](#styles-and-layouts)
  - [What a style rule costs](#what-a-style-rule-costs)
  - [A rule costs only the elements it could style](#a-rule-costs-only-the-elements-it-could-style)
  - [Layouts, styles and controls](#layouts-styles-and-controls)
- [The browser answers first](#the-browser-answers-first)
- [The widget vocabulary stays open](#the-widget-vocabulary-stays-open)
- [Render gates](#render-gates)
- [Renderers](#renderers)

## Leaf's interface

These rules hold for everything Leaf draws: its runtime, its chrome and its bundled
packages. Each section opens with a goal, which
`../skills/leaf/references/extending-leaf.md` ("Interface goals") gives other authors too, and the specs
under it are Leaf's own ways of meeting it; weigh a case no spec covers against its goal
and `../skills/leaf/SOUL.md`. A spec is guidance toward its goal, weighed
as root `AGENTS.md`'s opening says: a change that meets the goal more simply rewrites
the spec and its check. A spec names its check and owner where one exists. How
the owner meets it, and any exception the user chose for one surface, belong in that owner's header and
the check's credit, not here. Which specs should also bind other authors is still being
settled. Leaf targets desktop first, so judge layout at a representative desktop
viewport.

Every UI option left to the user carries a picture of its result (a still pair, sketch,
diagram or live sample). Whoever hands over or reviews a UI change both uses it and
looks at it (`/developing-leaf`, "Review a UI change"), with a `/ui-sweep` pass for a
theme or shared-control change. Every result a user reaches with a pointer must also be
reachable by keyboard and touch (`runtime/dom/keyboard/AGENTS.md`, "Touch routes"),
without a page-level binding per result; the route is owed to each result rather than
each pointer gesture (dragging a thread card aside needs none, since Escape also
uncovers the passage).

For a change that can alter browser startup (runtime, stylesheets, or vendored
bundles), compare base and head (`/developing-leaf`, "Compare checkout versions"). A
change that adds work before the page first shows the server's state says what the user
gains and why the work can't wait. A better look, a more immediate answer, or a step of
the Effect move is gain enough: the maintainer weighs how Leaf looks and responds far
above the bytes it loads. Take it and report the bytes rather than putting the trade to
the maintainer or building machinery to save them. Saving bytes that don't load before
that point (a lazy module's, a vendored file's, or the install's) doesn't by itself
justify a change.

### The page holds still under the user's aim

A change the user didn't make moves nothing they are reading, pointing at or typing into,
since that would take their place and their aim away in the middle of the task
(`../skills/leaf/SOUL.md`, "Preserve the user's attention and work"). Every hold costs
code on each later change, so the guarantee is owed to the paths users take often: a
rare path the user takes in at a glance may move what is on screen rather than carry a
mechanism of its own (`../skills/leaf/SOUL.md`, "Keep Leaf's code plain").

A hold rule is tested in `tests/journeys/test_page_holds_still.py`, whose cases cross
places the user can be with changes that can arrive. A new rule joins it as a place, a
change or a move the user chose, and takes no browser test of its own, so each rule is
stated once and a new surface costs one row. Run the cases a change adds or touches by
`-k` before handing over: a new row leaves the test function as it was, so a pull
request's `test` job doesn't select it (`../tests/AGENTS.md`, "Run what the change
needs"). A separate test is for what those cases don't measure, such as that news the
rule draws at once is drawn.

- **Controls stay where the user aims.** A state change may repaint any box. What a
  press changes grows or shrinks its box away from the edge the box holds (next spec),
  whatever was pressed, so a pressed control between that edge and the change stays
  where it was, and one past the change moves with it, as a disclosure opening above its
  button moves the button down. A box that holds its size while the press acts keeps the
  control still. That is the platform's rule: CSS scroll anchoring prefers a focused text
  field or the find match as the node it keeps still, never a pressed control. When the
  press removes the control, the press's result takes its place, and that may be the
  next item's same control, as when Resolve in the floating panel moves the user on to
  the next thread (`panel/floating-panel.js`); a change the user asked for may reflow what it
  replaces, with motion the eye can follow. A scroll the gesture makes carries the
  pressed control only to bring it whole into a scroller that showed part of it, or
  where the gesture says it takes the user somewhere. Without a gesture, as when news
  arrives, a box may grow or shrink into free room, but reading content and controls
  stay put. The exception is a thread card narrower than
  the measure, which the user chose to let widen once when a long message arrives,
  carrying its controls; a card standing by the edge its words end at carries its words
  instead
  (`data-lf-widens`; `annotations/annotation-overlay/thread-preview.js`).
  No hard-to-undo action arrives under a pointer
  that hasn't moved. A reveal on hover, focus or a key never moves its ancestors or
  siblings, and typing may grow a field but never moves it. Check: `tests/shift_watch.js`,
  whose header lists what it credits.
- **A box's controls stand on an edge the box holds as its content changes**, or the
  box holds its size while they act. A thread card holds the edge it is attached by,
  and beside its subject the top of its reply box while the user writes words in it; the
  floating panel, standing on the window's foot, holds a list's foot, and a thread's
  height while a press on its head line acts. Each box's header says how
  (`panel/floating-panel.js`, **Opened**;
  `annotations/annotation-overlay/thread-preview.js`). Where siblings inside a bounded
  box share height, such as a scrolling view beside a growing field, cap the outer box
  so one sibling's growth or collapse trades space with the other instead of bouncing
  the box's opposite edge.
- **News moves what the reader reads only in the thread they are in.** News from the
  server grows above the screen, where scroll anchoring absorbs it, or below it. In the
  thread the user is in, what it adds draws at once, as in a chat: the page scrolls
  what stands above the control they are on up by the growth, and where the page can't
  scroll that far the control moves by the rest. Anywhere else on screen, and for a
  settlement (resolving or reopening) in their own thread, a thread keeps what it drew
  behind a fixed-size control until the reader goes to it. A thread not drawn yet, one
  the agent starts or one a reply reopens out of a closed Resolved disclosure, draws at
  once, the rare path the user chose to let move what follows it. An
  exception the user chose stays with its owner, as the floating panel's growth for an
  answer the user waits for (`panel/floating-panel.js`) does. Where news grows a thread's own
  box, the panel's view or a margin card, the growth may carry the box's secondary
  controls, such as Resolve or a message's pencil, from under a pointer resting on one;
  the words the user is writing and their Send stay (the user's choice). A view that
  scrolls glides to its end (`records/thread/thread-card.js`), and a message this tab
  sends (`[data-lf-attempt]`) enters smoothly (`@starting-style` in
  `styles/components/response.css`).
  Check: `test_news_just_after_a_press_moves_nothing`. Owners: `records/thread/held-news.js`,
  and `threadsListing` in `panel/threads-controller.ts` for the rows of Threads.
- **What the reader reads stays put through re-renders and revisions.** The browser's
  scroll anchoring holds it while content above changes height, so a render keeps the
  nodes it doesn't change, as a revision's patch, a widget whose module declares `lfPatch`
  and a message's words (`setRenderedChildren` in `dom/dom-children.js`) do. Leaf turns
  anchoring off in a box the reader reads in only while its own motion moves the box,
  as a glide does, whose landing then places the destination (`dom/scrolling.js`). A revision then restores the reader's
  landmark (`features/version.js`). One Leaf hold, acting once, keeps what anchoring can't: the
  control under the user's hands; for a reader whose focus is scrolled away, the
  reading line where growth starts between anchoring's box and it; and a place the
  change hides. A reader who focused nothing is anchoring's to keep. A reading from outside the tab
  takes it where it is applied and keeps it once the page shows it
  (`host/state-application.js`), whichever surfaces the reading redraws. A surface that
  changes with no reading behind it takes the same hold around that change, as Page
  Map does when a widget's own contribution joins it, and the dial around its fold; a
  gesture's own result is its handler's to place. Owner: `readings/user-place.js`
  (`holdUserPlace`, `holdPlace`, `holdPlaceOf`), whose header records the costs the
  user accepted.
  Checks:
  `test_an_edit_above_the_paragraph_read_holds_it_with_the_reply_box_scrolled_away`,
  `test_a_thread_joining_page_map_above_the_row_the_user_is_on_leaves_it_still`.
- **Nothing Leaf draws moves the page's content.** Pins, passage marks and runtime
  controls sit over the page and take no space, and no rule pads or widens a block to
  make room for them. The rail sits right of `main` when the window is wide enough and
  never moves or narrows the column (`../skills/leaf/references/page-layout.md`, "The
  rail and the margin"). Native block flow and wrapping rows place the page's own
  sidebars and notes from the first paint, and `runtime/readings/content-layout.js` reads their
  CSS geometry for annotations and never reallocates document space. The floating
  panel stands over the page too, with no room kept for it: the page lays out in the
  whole window, and the user folds the panel to its leaf where it covers what they
  read; it folds itself where focus lands on a place it alone would hide
  (`panel/panel-keyboard-controller.ts`, `giveWay`). Leaf's landings and readings of what the user sees count the panel's box
  (`dom/geometry.js`, `declareCover`). Checks:
  `test_a_comment_leaves_its_block_as_the_page_wrote_it` and the shift watch. Owner:
  `annotations/annotation-overlay/margin-placement.js`.
- **A box floating over the page grows inside the window**, toward the edge that has
  room, and sending and later growth never scroll the page to make room. Owners:
  `annotations/annotation-overlay/comment-placement.js` for attachment and bounds, and
  `annotations/annotation-overlay/thread-preview.js` for the edge a card holds. A freshly opened card
  may scroll to open clear of its target, and otherwise only a field in flow scrolls to
  keep its controls in view (`records/thread/reply-landing.js`).
- **Readable content comes before activation.** Authored HTML paints while browser
  modules load. Each widget owns one view across its lifetime ("Renderers"). The view
  draws beside the widget's authored children or shows them through a native slot;
  either way they stay in the light DOM, and CSS owns their initial layout. Each
  control waits only for the behavior or state it needs, and nothing holds the whole
  document behind widget readiness (`../skills/leaf/references/extending-leaf.md`,
  "Widget components and lifecycle").
- **A widget grows with its content.** In ordinary flow a widget grows with its content,
  and keeps its visible geometry as its state updates. It scrolls inside itself only when
  its task needs a region kept in view while its contents move, or for a live stream
  whose newest entry the reader follows, and then declares `--lf-holds-height: 1`. Checks: the widget
  quality checks `keeps-first-box` and `grows-with-content`
  (`src/leaf/pages/render_gate/widget_quality.py`).
- **Room is held only for what will be drawn.** A state that may never come, such
  as a failed save, shows in a slot already on screen, as a message's head carries its
  delivery status, and the user's gesture makes the room it needs. Feedback may repaint
  a control or change its label, but never its size: `data-lf-room` (`controls.css`)
  sizes a label to the widest of the words it can show. Adjacent actions keep their hit areas
  apart.
- **Shared containers determine control dimensions.** When several modes share a
  container, as the comment field, page search, Threads' search and a thread's reply
  share the floating panel's field, the container sets its dimensions from a theme token
  and each mode's controls fill it. It grows only for content, such as typed words, or
  an explicit action, such as More room. A one-line control's visible height is
  `--lf-line` (`styles/tokens.css`). A field that runs to its frame's edges adds the
  frame's padding to that height, as a thread card's reply box does, a comment box
  does in the frame of the card it becomes, and the floating panel's field does while
  it holds the caret. A control's touch target meets the minimum
  `surfaces.css` sets; a control that derives its height from its font or the touch
  minimum instead changes the height of every container that holds it. Checks:
  `test_whatever_the_field_holds_the_row_keeps_its_line` compares the row's height with
  its token in each mode, since a check that controls fit the row would pass a row that
  grew to fit them, and `tests/swap_watch.js` fails a flex row whose height follows a
  replacement child.
- **A runtime region whose contents rearrange inside it declares `data-lf-reflow`** on
  the box that owns the space: `text` where its labels may rewrap while its controls
  stay put, as in a message header, and `append` where it grows only at its end, as a
  thread card's transcript does. A nested region keeps every guarantee of the regions
  around it. The `tests/shift_watch.js` header says how the watch credits each.

### Typed words survive

Words the user has typed are work they haven't sent yet, so nothing Leaf does takes them
away or moves them out of reach (`../skills/leaf/SOUL.md`, "Preserve the user's
attention and work").

- **Typed words stay in their native editor until the user puts them away.** A box
  holding words closes only on a key or press meant to close it (Send, Cancel, Escape, a
  press elsewhere, another target) or when its subject leaves the document, never on a
  scroll, resize, timer or server news. Geometry decides where the box sits, never
  whether it exists: a box a scroll carried away comes back when the user types into it
  (`readings/off-flow.js`), and Resume writing (`g i`) shows the same editor. A re-render that
  replaces the box's node hands its words and caret to the replacement. Checks:
  `tests/words_watch.js` and `typed_box_findings` in the render gate tests. Owner:
  `annotations/annotation-overlay/composing/floating-response.js`.
- **Editing something keeps it where it stood and as it read**, so the user finds what
  they meant to change where they saw it, and sees what saving will show. Opening a
  message, a draft or any value for editing draws it in its display's place and face:
  every line of its words keeps its position, type and breaks, and its pictures and
  other parts keep their places and sizes. The editor adds only what editing needs, such
  as a field's frame, Save and Discard, or a picture's removal mark, in room the display
  already has: around the content, or at the head where the display's own control
  stood. Where the frame needs room the display lacks, the display keeps that room at
  rest, rather than the content moving on opening, as a scroller holding messages keeps
  the thread's text inset beside them. Checks:
  `test_a_rewrite_keeps_the_message_as_it_stood` and `test_a_draft_edits_where_it_reads`.
  Owners: `records/thread/message-edit.js`, `.lf-msg-editor` in `styles/components/response.css`,
  and `annotations/composing/text-field.js`.

### A gesture shows its result at once

What the user's act decides by itself appears as they make it, so they see that it took
effect without waiting on the server (`../skills/leaf/SOUL.md`, "Make the work
concrete and playable"). Root `AGENTS.md`, "Responsiveness" and "The document starts state; the log
changes it", say which results the browser draws and which wait for the server's
reading.

- **The result confirms the gesture.** The new content and its Undo confirm success, so
  success needs no notice beyond the announcement for a listener. Content whose result
  only the log can supply, such as a message being sent or an upload, waits with
  `aria-busy`; a control a package marks busy fades after a delay, so a fast answer shows
  nothing, and keeps its cursor. Persistent status text is for a state the user must
  return to, such as a failure, or a quiet resting cue where edits write straight to
  disk with no Save button (`lf-file-editor`'s "Auto-saves").
- **The pressed control stays live.** It draws from the same reading, the pending
  gesture included, so it shows no busy or disabled face while the gesture travels, and
  a second press does what the control then says, such as Undo, which names a pending
  gesture by its attempt.
- **A refused or undone gesture gives back what it took.** A refusal restores the
  server's state, and delivery says why in the notice seat. A refused send returns the
  words to their box (`standGesture` in `records/draft-delivery.js`), an undone message or rewrite
  returns them to the draft they were written in (`giveBackWords`), and a gesture that
  moved the user, such as resolving a thread, leaves them at its place again (`records/undo.js`
  owns where undo leaves the user).

### Controls are few and quiet

Leaf's controls compete with the page's own words for the reader's attention, so each
earns its place against the content and takes no more room or emphasis than its task
needs (`../skills/leaf/SOUL.md`, "Let the user work as directly as in a terminal").

- **A surface at rest shows only what its task needs**, and the leaf's menu holds the
  rest. Symbols, below, are no licence for more controls.
- **A control takes only its own room.** Leaf never reserves a strip, a row or
  full-width padding to seat one small control. The control joins a line that is
  already there, such as a head, the line over a field or a row's end, or a corner its
  content leaves free.
- **A control shows a symbol where a standard symbol for its action exists, and its word
  where none does.** A standard symbol is one readers already know for that action from
  the software they use, such as ✕ for close, ✓ for resolve, ‹ and › for back and next, and
  the symbols for play, pause, copy and undo, so they can tell what the control does
  before hovering it; a symbol is smaller and quieter than a word. The control names its
  action from `ACTIONS` in `runtime/lib/icon-paths.js`, which gives it the action's
  symbol, and says its name as its accessible name and its preview (below), without the
  word beside the symbol.
  An action shows one symbol, or one word, wherever Leaf offers it, so a reader who
  learns it in one place knows it in every other, and a press names an action, never an
  icon, so its symbol can't drift. One control whose symbol follows its state, such
  as play turning to pause, replaces a button for each state. A symbol only related to
  the action, such as a speech bubble for answering a question, leaves the reader
  guessing, and a preview doesn't fix that: the reader must already suspect the control
  to point at it. The rows of the leaf's menu keep their words, since the user opened
  the menu to read them. A reaction shows its emoji with no word, since the emoji is
  the message the user sends rather than a symbol for an action: the maintainer chose
  to let the user and the agent work out what each emoji means between them.

### Pointing reads; pressing acts

Hovering, Tabbing onto or holding a press on a mark, control or value shows its whole word
and a preview of what pressing it opens, or of the fact it stands for, so the user can
judge whether to go there before going (`../skills/leaf/SOUL.md`, "Make the work
concrete and playable").

- **A preview reads and never acts.** It says where a thread stands, what a link points
  at, what caused a change or the time behind an age; a control's says its word and
  each key that presses it from where the user is, as a key chip. Every preview wears one face, its name
  and key chips on the first line and its detail under them. It stands over the page
  beside what it previews, where the browser keeps it as the target moves, clear of
  the target's focus ring and inside the window, covering none of the targets beside
  it where a side is free of them, moves nothing around it
  ("The page holds still under the user's aim") and holds no control. The pointer can
  cross onto it and read it there (WCAG 1.4.13). Revealing a block's own controls, as Copy appears on a
  code block, is no preview and stays its block's.
  A thread's words and its margin entry read one preview, made from the reading every
  surface paints the thread from (`threadPreview`), and an age reads its clock time in
  the reader's zone (`agePreview`). Checks:
  `test_a_thread_previews_where_it_stands_from_its_words_and_its_entry`,
  `test_an_age_previews_its_clock_time_in_the_reader_s_zone`.
- **Every route that aims reads it.** A resting pointer reads it after a short dwell,
  keyboard focus Tab or Shift+Tab moved at once, since Tab is the keyboard's pointing,
  and a finger by a long press, the touch form of pointing, whose release presses
  nothing and leaves the preview standing until the next press, while a tap still
  presses, so a finger reads without acting and without sliding off, which on touch
  often scrolls instead; where a surface
  can't take a hold, it says the words at rest, as a panel row's cut words stand whole.
  So no fact is said to hover alone. A command's landing reads nothing: a walk such as
  `m`, an arrow key, a surface placing focus as it opens or handing it back as it
  closes. What the user asked a command for is the place it lands on, already in front
  of them, so a preview there would cover it and take their next Escape, and `K` reads
  it there on demand, inside a modal dialog too, as an editor's hover key does
  (check:
  `test_a_walk_s_landing_previews_nothing_and_tab_reads_it`). `K` also reads where
  the caret stands, inside what focus is on or anywhere while nothing has focus.
  Caret browsing in Chromium and Firefox walks the caret through words that take no
  focus, so there an element such as an age previews to the keyboard without a Tab
  stop of its own (check: `test_k_reads_the_caret_where_no_tab_reaches`). Safari has
  no such caret, so an age reaches the keyboard there without one: a row that shows
  an age names its clock time in the row's own preview, and an age an author wrote in
  the page takes a Go-to hint (check:
  `test_an_age_reads_its_time_to_the_keyboard_with_no_caret`;
  `../notes/browser-support.md`, "A keyboard caret in Safari"). A preview the user
  put away stays away until they aim again, whatever the element declares meanwhile. A `title` is its writer's: the
  browser's tooltip shows it to a pointer, and Leaf's preview to focus and a finger,
  so two tooltips never stand together. Leaf's own controls declare their words to the
  preview and write no title on Leaf.
- **A preview says what its target doesn't.** It carries what the user can't read
  where they aim: where a link or mark leads and what waits there, the fact behind a
  compact face, as the clock time behind an age or the value under a chart's point, a
  symbol's name, and the keys that press it. It never repeats what the target or what
  stands beside it already shows whole, such as a control's label, a menu row's key
  chip, a figure's caption or a row's heading, and a figure, chart or drawing previews no
  name of its own, since its content is what the user is looking at. Words a box cuts
  short, the target's or one around it, aren't shown, so their preview reads them whole.
  What has nothing more to say previews nothing. The browser's tooltip answers to the same rule: a `title` or an SVG
  `<title>` shows over everything inside it, so Leaf names a drawing for a reader who
  can't see it with `aria-label`, as `lf-diagram` does with Mermaid's `accTitle`, so no
  diagram shows its name as a tooltip (check: the `lf-diagram` case in
  `tests/smoke/test_plain_page.py`).
- **One owner shows every preview.** An element adds to what pointing at it reads
  (`lfPreview`, `../skills/leaf/references/extending-leaf.md`), a control's
  word and keys come from its name and the register, a link an author wrote into the
  page shows the place it names (`runtime/annotations/place-preview.js`), and a range's owner says
  where the pointer or a holding finger rests on it, as a thread's passage marks do
  (`annotations/anchor-paint.js`). `runtime/annotations/preview.js` shows one at a time on every route, puts it
  away on leave, blur or a press, and gives a screen reader the words it shows on focus
  as the focused element's description.
  While one stands it is Escape's first step, which does nothing else, so a preview
  over the surface the user is in never costs them that surface (WCAG 1.4.13). Checks:
  `test_a_control_previews_its_word_and_every_key_that_presses_it`,
  `test_a_link_into_the_page_previews_where_it_points`,
  `test_a_range_previews_beside_the_line_the_pointer_rests_on` and
  `test_a_finger_holding_a_thread_s_words_reads_it_above_them`.

### Visual treatment carries meaning

Each treatment draws the eye, so each marks hierarchy or state, and a difference the
reader sees always means something (`../skills/leaf/SOUL.md`, "Let the user work as
directly as in a terminal").

- **Contours are solid.** A dotted or dashed line marks a distinct state, such as a
  drag placeholder. One contour shows one control state, and a segmented group shares
  one-pixel seams. A box edged on one side is never rounded: mark a state with a
  whole contour, or a stripe on a square box. Avoid reflexive cards, tints, gradients and
  soft shadows. Check: `leaf-css/no-rounded-side-edge` (ESLint, plus inline HTML
  `<style>` blocks in `tests/runtime/css-rules.test.mjs`).
- **A box inside a frame either meets its edge or stands clear of it.** A box that
  meets its frame's edge, as the floating panel's field and a thread card's reply box
  do, takes the frame's rounding at the corners they share and is square at the
  others. A box that stands clear, by `--lf-clear` or more, keeps the corners its kind
  takes (`styles/tokens.css`, at `--lf-r`). A mark round by meaning, such as a dot,
  stands clear by `--lf-clear` and never touches an edge. A thumb that slides along its
  track keeps its corners wherever it stands. Boxes joined at seams count as one box.
  Check: the faults `leaf-dev stills` reports (`dev/leaf_dev/geometry.js`).
- **A word about shown material stands outside it.** Where the page shows an
  interface rather than says something, as a capture or a quoted sample does, a word
  about it, such as Before and After or a sample's note, stands on the page just above
  its frame or gutter. Inside, the word reads as part of the interface, which could
  have drawn a band or a heading of its own.
- **A hover tint waits for a pointer that hovers.** A finger leaves the control it
  tapped matching `:hover` until its next tap elsewhere, so a tint, wash or ink that
  `:hover` draws stands under `@media (hover: hover)`, and a tapped control looks like
  its neighbours. A rule pairing `:hover` with another state splits its hover half out.
  A library's own hover fill, which Leaf can't wrap, is undone under
  `@media not (hover: hover)` (controls.css, "Face: Word"). Checks:
  `leaf-css/hover-media` (ESLint) for Leaf's sheets, and
  `test_a_tapped_button_looks_like_its_neighbour` for the library's fill.
- **One role, one face.** Two controls of one kind look the same, and a face used twice
  is a token or a shared rule ("Layouts, styles and controls", below, says how code
  keeps this).
- **A mark's colour says one thing, the same on every surface, and On Me outranks
  threads.** A mark reads the role for whose mark it is (`styles/tokens.css`, "Leaf's
  own marks"), never a hue, so the user's turn (`--lf-ok` on margin badges, contents
  marks, side-list tab marks, unread dots and panel/preview accents; deck waiting pips
  stay neutral (`--lf-rule`) because `done` pips use `--lf-ok`),
  a thread or the agent's work (`--lf-accent`), what changed (`--lf-muted`) and what is
  settled look consistent across surfaces. On Me is a higher level than threads: where a
  surface marks or counts what waits on the user (contents, side-list tabs and parts,
  tallies, decks, regional walks and unread dots), an open anchored thread waiting on
  the user elevates to On Me, and On Me leads over ordinary threads. Every surface that
  shows unread state paints `unread` and `attention` from one value, so the leaf's dot,
  Threads, the panel, a margin entry and the Page Map change together, and marking read
  never moves the user.

### Motion is brief and keeps the user oriented

Motion helps the eye follow a change, and costs the user time whenever they wait for it
(`../skills/leaf/SOUL.md`, "Preserve the user's attention and work").

- **Nothing the user must read, press or decide waits on a clock.** Motion the user waits
  on stays under 300ms. A delay may hide a flicker but never adds a minimum spinner time
  or a staged reveal. `runtime/dom/motion.js` owns the shared motion gate, easing and
  reduced-motion check, and a script gates its motion and smooth scrolls on
  `motionPlays()`. `state.css` alone answers reduced motion for Leaf's CSS; a sheet adds
  its own `@media (prefers-reduced-motion)` only where that guard can't reach, such as a
  closed shadow part or `::details-content`. `--lf-motion-*` properties set every finite
  duration and curve: the theme's for the document, and a runtime surface's own sheet for
  that surface, as `floating-panel.css` does for the panel. A script reads one with
  `runtime/lib/motion-timing.js`. Checks: `leaf-css/theme-motion`,
  `leaf-css/reduced-motion-owner` and `architecture/motion-plays` (ESLint).
- **How often an act repeats decides whether it moves, not what started it.** What the
  user does in runs, such as stepping through a list, a timeline or a tab strip, or
  holding a key that repeats, shows each result at once, since motion trails every
  step after the first: a tab strip's line travels for a pointer and lands at once
  under the arrow keys, and a preview fades in only when no other stood just before. A
  control offered on hover or focus may fade in when revealed, and hides at once on
  leave so sweeping across rows never trails.
  Typing never tweens a text field's words, its box's edges, or a list being filtered:
  typing resizes the field and its container in one frame (check:
  `tests/journeys/test_floating_box_motion.py`). A deliberate change of a container's
  size, such as folding the panel, More room, a view switch, a card switching threads or
  a send, may tween its edges (`createHeightTransition` in `runtime/dom/motion.js`,
  `runtime/panel/box-motion-controller.js`), and the box rests at its natural size. Motion that shows
  where something came from or went plays for a key as for a pointer, as a sent message
  rises into its thread, a panel view grows from its row, a resolved thread folds away and
  the page glides by a paging key.
- **Animations are restrained and finite, and acknowledge state changes.** The one continuous animation
  is the sheen (`@keyframes lf-sheen` in `styles/components/surfaces.css`), which marks
  agent work in progress. It stops when the work ends and is static under reduced
  motion.
- **The panel's leaf has a personality, and the user is still evolving it.** Leaf's
  mark answers moments with a brief gesture (`runtime/panel/box-motion-controller.ts`, `MOTIONS`),
  such as a nod at the user's own key or a twirl as On Me empties, and droops while the
  agent is away. A change that adds a moment the user notices, such as a new kind of news,
  asks whether the leaf should answer it (`runtime/transport/notifications.js`, `gesture`). Each
  gesture so far moves the whole mark; giving the mark parts that move on their own,
  such as a blade that flexes on its stem, would give it more dexterity, and `MOTIONS`
  says what that takes.

### A region that must scroll behaves like the document

A region that scrolls by itself splits the reader's place in two, so it moves and is
reached like the page around it (`../skills/leaf/SOUL.md`, "Preserve the user's
attention and work").

- **A necessary scroller works like part of the document.** It passes scrolling on to
  the document at its edges, except at a bounded task or a modal. Wheel and touch keep
  moving through content; pan and zoom need a deliberate control. It has a keyboard
  route, visible bounds and visible focus, which `reachScrollers` in `runtime/dom/reach.js`
  supplies by giving every scrollable box a tab stop and painting the edge its content
  continues past. An object taken out of flow for inspection restores the selection and
  the document position on return. Checks: the reach tests and the axe sweep;
  `/ui-sweep` reviews scroll chaining and the return from inspection.

## Styles and layouts

Stylesheets apply in cascade layers, ranked by whose element a rule styles
(`DOCUMENT_LAYER_ORDER` in `layer.py`; `../skills/leaf/references/extending-leaf.md`,
"Themes, styling, and Leaf's chrome"): a theme's rules for the author's content below the page's
`base` layer, and Leaf's rules for what it draws above it and below the page's other
layers and unlayered rules. A widget package's
rules name the widgets they style, so a rule several packages need belongs in the
kernel. The page's unlayered rules, its layers after Leaf's and a package's overrides
reach widget controls as they reach the page's own; the chrome keeps unlayered page rules up to one class's
weight off itself (`styles/chrome-guard.css`), and a package restyles it on purpose by
part from its `chrome.css` (`chrome_restyle` in `layer.py`).

### What a style rule costs

A `:has()` rule can turn a local write into a restyle of the whole page or chrome. One
rule anywhere whose subject after a `:has()` names no element can make every write to
a state another `:has()` reads, such as a hover, restyle the page
(`leaf-css/has-typed-subject` in ESLint says which subjects name
one), and a condition on the chrome root, `body` or `html` is
re-evaluated on writes below it. A `:has(~ …)` asked of elements most selectors reach,
such as every child of `main`, makes each such write restyle every block before the
one written (`leaf-css/has-sibling-rare-subject`). Prefer
a class that names the targets, or a condition its owner sets on the styled element
or its parent, such as a property a style query reads, and count what each write
restyles with `leaf-dev bench --read count` (`styles`).

A `:has()` on a compound that a combinator follows, as in
`table:has(…) > * > tr > :first-child`, is asked again for every element the rule
tests, and Chromium answers a `:has(> …)` by reading the children afresh each time,
so the rule's cost grows with the square of the sibling group. Chromium keeps its
answer to a `:has()` whose argument starts with a descendant combinator for the
whole restyle, so put one that most elements fail ahead of the exact question, as
`table:has(th[scope="row"]:first-child):has(> * > tr > th[scope="row"]:first-child)`
does, or qualify the compound with a class that rejects most elements. An `@scope`
rooted on the compound also answers once, but its root needs a class, id or
attribute (`leaf-css/has-typed-subject`), and it reaches
only the root's subtree, never its later siblings.

No `:has()` reads where focus is, by `:focus`, `:focus-visible` or a mark `dom/focus-paint.js`
writes: each can make every focus move restyle much of the page
(`leaf-css/no-has-focus`). A rule for focus anywhere in a box reads the box's
`data-lf-focus-within` or `data-lf-focus-visible-within` in the box's own compound.
Chromium answers a change to a state that a compound before the subject reads by
restyling every element under the changed one that the subject could match, whether or
not the rule matches there. Focus marks every ancestor of the focused element, `main`
included, and Go-to marks `body`, so a subject naming only a type, as `td` or `a` does,
restyled every cell or link on the page as focus entered `main`. What the box holds
names a class only it carries (toc.css, the map's words), or asks the box for a
property the box sets by a style query on a container the box names (prose-face.css, the
sticky row names). The query leaves what the box holds alone only while no style under
the container depends on it; once one does, Chromium restyles everything under the
container when the property changes. An inherited property restyles everything the box
holds when it changes, and so does an explicit `inherit` on each element between the
box and its readers. A rule for one control's focus
reads the box that control names with `--lf-focus-box` (base.css), which `dom/focus-paint.js`
marks `data-lf-control-focus` and `data-lf-control-focus-visible`.

Firefox restyles more widely than Chromium in two cases. It can't file an attribute
selector on `class` under a class name. So a `:has()` that reads one, such as
`[class^="layout-"]`, directly or through a nested rule's `&`, is asked again on every
class change below it, and Firefox restyles everything its anchors hold. Name the
classes instead (`css/selector-complexity` refuses `[class…]`). And once Firefox has
asked a position counted from the end of a box's children, such as `:nth-last-child()`
or `:last-of-type`, it restyles the box and everything in it whenever a child is
inserted or removed. A position counted from the start restyles the later siblings and
everything in them, and `:last-child` only the children at the edge. A rule whose
subject names no key asks the position of every box, `main` included, so key such a
rule on a class or attribute, as rendered.css keys the end edge of a widget's outlet on
`[data-lf-authored]`.

An explicit `inherit` of a property that doesn't inherit costs even when the property
stays the same. Once a child of a box writes one, Chromium restyles every child of the
box whenever the box's own style changes, as it does when a mark or ring is drawn on
the box (`test_holding_alt_over_an_article_restyles_none_of_the_sections_in_it`).
Register a property that boxes pass down as inheriting, and set it back on the boxes
it must not reach (layouts.css, `--lf-prose-measure`).

A `::highlight()` rule with no originating element adds to the restyle of every
element, on every page, whether or not the highlight has a range there. Name the
elements whose text the ranges paint. The comment marks can land on any text, so the
runtime marks each element holding marked words (`lib/keeps.js`, `holdWords`) and
their rules name those. A rule on the root alone would reach other elements only
where highlight styles inherit, and there it pins every mark to the root's tokens and
`color-scheme`, and makes Chromium restyle every element when even a non-inheriting
custom property changes on `html`.

### A rule costs only the elements it could style

A rule should cost only the elements it could style. In Chromium, a rule costs every
element unless it names a key: Chromium files each rule under one id, class, attribute
or type its subject names, and skips a rule at once for an element whose ancestors lack
the key an ancestor compound names. A key counts alone, in an `:is()` or `:where()` of
one selector, or in a nested rule's `&` when the rule it stands in has one selector. A
list names none, so `:is(.a, .b)`, `:where(p, li)` and `&::after` under two selectors
each cost every element a match. Write each member as a selector of its own, as
`.a, .b`. Where a lighter member must keep the list's weight, name the key at no weight
before the list, as `:where(.a):is(.a, .b[x])`, and in a nested rule under a list name
one, as `&:where(.a)::after`. Or give the rule an ancestor that names one, as
`:where(svg) :where(:not(foreignObject *))` does. A subject that can name none, such as
`*` or a frame's edge trims (`rendered.css`), costs every element, so write one only for
what every element needs. Check: `leaf-css/selector-subject-key` (ESLint).

### Layouts, styles and controls

- **The page owns its arrangement.** A page arranges itself with a shipped Layout
  class (`layouts.css`) or its own CSS. Leaf owns only what pages and widgets share: the
  bands, the reading measure a Layout sets, and each widget's duty to fill the box it
  gets, declare its minimum, and never widen its container.
- **A Layout, a style and a widget never read one another.** A Layout sets where boxes
  go and how large they are, a style (`base.css`, with its tokens in
  `styles/tokens.css`) sets type, spacing and form as tokens, and a widget reads only
  its own box and the theme's tokens. A widget therefore behaves the same in a shipped
  Layout as on a hand-written page that gives it the same box.
  Where one must react to another, the owner sets a token describing the box, such as
  `--lf-full-height`, and the reader matches it with a style query; a width needs no
  token, since a size query on the reader's container answers it. Before adding a token,
  ask whether a hand-written page with the same box would want the same answer. If not,
  the token describes a Layout rather than a box. Checks:
  `leaf-css/layout-style-isolation` and `architecture/layout-style-isolation` (ESLint).
- **A control wears its role's face.** Code builds a control by its role, with
  `offerAction`, `pressAttributes` or `actionPress`, and never names a face's classes, so two controls
  of one kind can't look different (`runtime/lib/control-faces.js`, `ACTION_FACES`,
  lists the roles). Only the role's rules in `controls.css` draw a press's ink, ground,
  frame and lift; a difference between two presses of a role is a variant the role
  declares, an attribute on the press, and a surface sets only its type and density. A
  new role needs a difference in the user's task, not only in a widget's taste. Checks:
  `architecture/controls-by-role`, `architecture/press-role` (ESLint), and
  `test_a_press_wears_its_role_s_face_alone`.
- **Leaf's elements wear only Leaf's names.** A class or data attribute the runtime
  or a package module writes starts with `lf-` or `data-lf-`, the names `page check`
  refuses an author (`../src/leaf/validation.md`), so a page's CSS for its own names
  never reaches Leaf's elements; a page restyles Leaf on purpose through the theme's
  tokens. The kernel's rules name no class a page coins for itself either, so a page's
  own `.button` or `.choice` keeps its author's look. A page's own controls take Leaf's
  faces by element, where its theme imports Leaf's control faces, never by writing
  Leaf's names (`styles/components/controls.css`, "The faces of Leaf's control
  roles"); the `lf-` classes a page may write are those a kernel idiom declares, such
  as `lf-scroll` or `lf-tag`, which `page check` therefore lets it write. An idiom's
  rules name the bare words its entry tells an author to write with it, since they
  reach nothing outside the idiom: a variant beside its class, as `.warn` in
  `.lf-tag.warn`, and a drawing's marks inside `svg.lf-drawing`, such as `.box`. The
  kernel's other classes for authors are the Layouts' (`layout-column`,
  `layout-workspace`).
  A library's names on an element Leaf draws for that library, such as Pierre's row
  attributes, stay the library's.
  Checks: `test_leaf_writes_its_own_marks_under_its_prefix`,
  `leaf-css/kernel-no-coined-class`, and `architecture/kernel-selector-boundaries`
  (ESLint).
- **A face used twice is a token or a shared rule.** Colours, corner radii, motion
  timings, page-layer `z-index` values and lifts (`--lf-raise-1` to `--lf-raise-3`)
  name theme tokens rather than raw values or call-site `prefers-color-scheme`
  overrides; `eslint.config.mjs` names the sheets that may declare them. Checks:
  `leaf-css/*` (`.config/eslint-css-rules.mjs`), `tests/model/test_theme_tokens.py`,
  and `test_the_shadow_shade_differs_between_light_and_dark_schemes`.
- **Words share a baseline by layout alone.** A row whose words must stand on one
  baseline aligns its items by baseline or sets the words in one face. A row that
  centres words of two sizes leaves their baselines apart by a fraction of the
  difference in their sizes. The user chose to leave that gap rather than close it
  with a strut, a line box shorter than its words or an offset, since each needs rules
  of its own around it and stays right only while a check measures baselines.

## The browser answers first

A script that recomputes what the browser's layout engine, cascade or focus model
already decides disagrees with it under zoom, subpixel rounding, a transform or the
page's own CSS. Before a module measures, positions, stacks, isolates or tracks
something, find the browser feature that decides it and shape the markup and CSS to
use it:

| Question                                                                   | The browser feature that answers it                                                                                                |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| How large a box is, including the widest of several labels                 | grid and flex tracks, `min-content` and `max-content`, labels stacked in one grid cell, `data-lf-room`                             |
| Where a box sits relative to another box or its scroller                   | the containing block, sticky positioning, anchor positioning, scroll timelines                                                     |
| Which of Leaf's surfaces paints over which, with the page beneath them all | the top layer, and stacking contexts: the theme's `--lf-z-*` ladder, inside the chrome's root after `body` at the largest z-index  |
| Whether a box is rendered at all                                           | `checkVisibility`                                                                                                                  |
| Whether a word in a box is drawn                                           | `checkVisibility` of the nearest box, its `content-visibility`, and the word's `visibility` (`readings/passages.js` `drawsWithin`) |
| Where the reader's place stays as content above it changes height          | scroll anchoring, over renders that keep the nodes they don't change                                                               |
| Which rules reach an element                                               | cascade layers, `@scope`, and a shadow root as the boundary                                                                        |
| How a widget lays out its parts for the room it has                        | a container query arranging the nodes the view draws once, so focus, folds and scroll stay in them                                 |

Where a feature nearly fits, change what the runtime asks of it, such as where a box
lives in the DOM. A module that answers one of these questions in script names in its
header the requirement the feature can't meet and the case that shows it, and without
that reason the change doesn't land. The same holds for patching a built-in prototype
or a dependency's internals.

Feature-detect only what a current stable engine lacks, and name that engine beside
the check (`// Firefox lacks ScrollTimeline.`), so the check goes when the engine ships
it. Call an API every engine ships directly, with no fallback, and record remaining
browser gaps in `notes/browser-support.md`, whose "Recording and assessing a gap" says
which ones Leaf's code corrects.

These script answers already exist. `dom/focus-paint.js` sets `data-lf-focus` and
`data-lf-focus-within`, because native `:focus` also matches retargeted shadow hosts
and a held label press; those attributes mark the user's current location, and rings are
styled with `data-lf-focus-visible` and `data-lf-focus-visible-within`, which also
follow the browser's focus visibility. `dom/geometry.js` decides whether the user can see a
box (`seenRect`), because Leaf's chrome covers the page without clipping it: each
surface fixed over the page declares the one box it covers (`declareCover`), and a box
is in front of the user where no scroller clips it and no such box covers it.
`readings/user-place.js` holds the user's place across one change (`holdPlaceOf`, and `holdPlace`
around a module's own), because scroll anchoring holds the first box on screen: it
can't keep still a control below growth on screen, the reading line below growth inside
that box, or a place the change hides.

## The widget vocabulary stays open

Core names a widget only when it is part of how Leaf works (root `AGENTS.md`, "Keep the
layer open"). Each declaration fact's meaning is its `$keys` entry in `registry.json`.
Use a boolean only when false has one clear meaning; otherwise declare named values.

Add a fact only where Leaf's server or `page check` must act on it without running the
widget's module, and the module can't keep the same rule itself. How an element stands
before its module draws is its package's stylesheet's to say. A rule about one
widget's markup that its module can check as it draws stays in the module, which reports a breach with an `error` event, even where
static validation could observe the same breach. The author then hears of the breach
from `page check --render`, and in a thread message only after the user opens the
thread. Keep a rule static where a breach would otherwise reach the log or a stored
decision (root `AGENTS.md`, "Leaf's role").

Python reads only the text changes the registry declares. A widget whose module may
change its words is opaque unless it declares `verbatim`: it and each of its authored
children are a passage cell, as words a module generates are (`data-lf-gen`). A
selection's context stops at a cell's edge and no quote runs across one, so a module
that rewrites or rearranges what it draws leaves the comments beside it on their words.
Words Python should read belong in the markup, where the file reads them (`content`).

## Render gates

Run `leaf page check <page> --render`, or the relevant browser test file, after
changing `leaf.js`, a runtime owner, a widget module, the registry or the theme
(`../src/leaf/validation.md`, "Browser validation"). Put a check on the side that
can observe the fact: static validation owns schema, ids, nesting, passages, event
shapes and file readings, and the browser owns computed layout, composed trees, module
writes, focus and replay idempotence.

The gates check contracts, not looks. Prove a change to what the page draws with
before/after stills of each state it touches (`/developing-leaf`, "Prove and hand off a
visible change").

## Renderers

Leaf's own code no longer uses Lit, and the work under way makes its Effect code
idiomatic: written the way Effect's and Effect UI's own guidance writes it
(`node_modules/effect/AGENTS.md`), with the runtime's state in Effect Atoms rather than
Preact signals. Where code a change touches is awkward to work with, move that code
toward this form rather than working around the awkwardness. Root `AGENTS.md`,
"Responsiveness", says how the move weighs against speed.

Leaf draws its views with Effect UI, so that every view is written, tested and
maintained one way. Every content widget, Leaf's bundled widgets and other authors'
alike, is its declaration, plus an Effect UI component defined with `defineWidget`
(`runtime/effect-widget.js`) if it draws anything. A widget that draws nothing, such as
a group that only names what it holds, has no module: Leaf sets on its element what its
declaration states, such as its role and name. So the package interface holds one way
to write a widget, and a new widget is written that way. Leaf's own elements that draw
no view but act on the author's nodes, as `lf-suggestion` marks its slots and offers
margin entries, stay plain custom elements on the protocol
`runtime/host/element-integration.ts` states, since `Contribute` couldn't carry what
they offer without growing the package interface (`widgets/lf-suggestion.js` says
what).
Leaf's chrome, the views the runtime draws itself, such as the floating panel and
Threads, draws with Effect UI at the boundary of a whole surface, since each component
keeps one renderer (below). A chrome surface has no element of its own. Its owner
mounts one root into a runtime-owned node with `mountChrome` (`readings/effect-root.ts`;
a widget's element mounts with `mountRoot`), gives it props, and hears what the user
did from its events, as the Page Map does (`panel/page-map-dialog.ts`). The surface
composes its parts as Effect UI child components rather than separate roots. Do not
slice an individual control, label or fragment out of an imperative owner into its own
`mountChrome` root. Either port the enclosing surface top-down, or draw a small
fragment with its owner's own plain DOM renderer until the surface ports. Each module's
header gives its contract.

Each port, the change that moves one view to Effect UI, is worth making because it
brings Leaf closer to drawing everything one way, whatever else it makes easier. It
leaves the view no harder to work on, and follows this rule:

- **A port deletes the view it replaces, and retires any interface name it leaves
  unused.** It exports each module of Effect or Effect UI it needs from Leaf's
  Effect UI bundle (`build/entries/effect-ui/entry.mjs`), and removes from the
  package interface any `widget-api.js` function or protocol event whose last use
  it drops.
- **A port names in its commit what it made easier** to build, verify or maintain,
  such as logic now under a Story test (`effect/ui/testing`). The Effect UI form
  costs lines of its own: the Schemas of the props, Model and messages, and the
  Command, Subscription or Mount that each effect's lifetime gives it (below). A port
  pays that cost rather than working against it, counting only the scaffolding each
  effect's lifetime requires. How simply
  the form can be written is a convention every port shares, settled once in
  `defineWidget` and this guidance. Beyond the form, a port adds no state, branch or
  mechanism the old view lacked unless its commit names what that gives the user.
- **A port writes its view the idiomatic Effect UI way**, and answers for speed as
  root `AGENTS.md`, "Responsiveness", says. Its one `leaf-dev bench` run, base beside
  head, reads a page full of its widget. Where one widget's input work grows with what
  it holds, such as a recording's moments, a diff's rows or the threads a chrome view
  lists, a bench page grows one widget's content, as `cards` grows one board, beside
  the page that grows how many a page holds where the view repeats, as `boards` does.
  The run drives the input whose work grows, adding a driver to
  `dev/leaf_dev/commands/_bench/inputs.py` where none does. Where no page the bench
  generates holds the widget, the port adds one to `COLLECTIONS`
  (`dev/leaf_dev/commands/_bench/pages.py`).
- **A widget that decorates the author's children draws in its light box**
  (`data-lf-gen`), as `defineWidget` does by default: before them, or on both sides of
  them or around them by placing them in its view with `authored` (the header of
  `runtime/effect-widget.js`). The element then holds the author's children, kept even
  where the drawing hides them, beside or inside what the view draws. So a port finds
  each reader that took the element's children for its drawing, or its drawing for its
  children, such as a stylesheet's or test's child selector, a query for the element's
  `pre` or a first-paint rule keyed on the children, and has it name what it means: the
  drawing by a class the view writes, its arrival by `lf-rendered`
  (`../skills/leaf/references/extending-leaf.md`), and the children
  through what holds them (`authoredChildren`). A shadow root stays only where the
  drawing can't yet share the page's tree, as lf-diff's notes, each under its line,
  can't.

A port that can't meet this rule stops before it lands, and its author raises it with
the maintainer.

A component's effects are values its `init`, `update`, `subscriptions` and view return,
as Effect UI's own guidance has them (`node_modules/effect/AGENTS.md`), so a test
sees each one: a Story sees the Commands `init` and `update` return and delivers a
Subscription's messages, and a Scene sees the args of each Mount the view issues
(`expectMount`). What the component can derive from its props and Model, it derives
where it reads them, and a message carries only what `update` decides. `init`, `update`
and `view` read no node, renderer or cache
(`../skills/leaf/references/extending-leaf.md`, "Widget components and lifecycle"), so a chrome component's owner
reads what its view draws from the page, such as the words of the editor's draft, and
passes it as a prop.
[`extending-leaf.md`, "Connection and Effect lifetimes"](../skills/leaf/references/extending-leaf.md#connection-and-effect-lifetimes)
owns the choice between an `inputs` listener, a Subscription and a Mount. In Leaf:

- An act done once, such as saving a draft or moving focus, is a Command that `init`
  or `update` returns. An act on starting whose inputs are ready in the props, the
  author's children among them, such as reading the page around the widget, is one
  `init` returns. An act beyond the component's own nodes, such as recording an action,
  opening a thread or announcing words, is one of Leaf's
  services (`runtime/effect-widget.js`, "Services"). An act on the nodes its view drew, or on the
  author's children it reaches through `inputs`, is Effect UI's `HtmlCommand` where
  that supports the act, and otherwise the component's own Command (`Command.make`).
  That Command takes the nodes as arguments and calls Leaf's functions on them, such
  as `holdPlace`, `motion` or `focusDestination`. A service standing for one of those
  functions would be a second name for it.
- A value the page around a widget reads from it, such as an output another widget
  binds, or one the tab keeps for its next root, is a member the widget declares
  (`runtime/effect-widget.js`, "Members"). The component reports its members' values,
  from its Model and props, to Leaf's `Members` owner, so it returns no Command for
  one.
- A Mount acquires what it needs, follows its args as each draw changes them
  (`changes`, which starts with the current args and may skip intermediate ones),
  and releases what it holds when the view stops
  issuing it. It keeps all of that in its own scope, never in a
  table keyed by node. It acts on its nodes itself, through Leaf's functions where Leaf
  has one, and tells `update` only what `update` decides. It keeps no copy of the
  Model's state, which it reads from its args. It doesn't build or write nodes the view
  could draw.
- To ask a Mount for an act that needs something only the Mount holds, name a target
  in the Mount's args, such as the point a chart's reader crosses from and the series
  they cross to. Only a Mount holds where a library drew a mark, the window of a frame
  it loaded, and the latest args it has received, which a walk's "Entry 3 of 14"
  reads as entries arrive while the user stays on the row the step landed on
  (`runtime/panel/page-map-dialog.ts`, `Walk`). `update` keeps the target in the
  Model, or a page script sets it through one of the widget's `properties`. A newer
  target replaces one the Mount hasn't reached, and equal targets reach it as one. The
  component's header says how a caller asks for the
  same target again, what a newer target does to one the Mount is still acting on, and
  what a fresh Mount does with a target already standing, as Effect UI's guidance asks
  (`node_modules/effect/ai-docs/src/90_ui/05_state/LLMS.md`, "Who owns the state").
- The view draws what its nodes say about the component, from its props and Model, and
  leaves Leaf's own marks on them, such as where focus stands (`data-lf-focus`), to
  Leaf, and a native disclosure's fold to the browser. Where what a node says depends on
  the page, such as the agent's name a receipt says, the component's owner reads that
  and passes it as a prop, as `inputs` does for a widget. Where a writer must register
  a node with Leaf, such as a contributed control's host registration
  (`features/contribution-controls.js`), it runs from a Mount on the node the view
  drew, starting before the draw commits (`beforeCommit`) where attributes must stand
  before the same draw places focus. Page Map's `PresentRow` is such a Mount, and its
  view draws the rest of each row from props.
- Use the view's handler (`on`) on a node it drew when the handler has the payload
  and timing the event needs. A handler and a declared key row each send a message and
  decide nothing else, apart from filtering the event and cancelling its default, which
  has to happen while the event is dispatched. A chrome view declares the key rows of
  a node it draws with `DeclareKeys` or `standKeys` (`runtime/dom/keyboard/scopes.js`
  says when to use each), and `runtime/dom/keyboard/AGENTS.md`, "Scope resolution",
  says which keys a focused text field or option keeps from the scopes around it. For
  a button the view draws and the row that names it,
  `../skills/leaf/references/extending-leaf.md`, "Commands and keyboard routes", says which of the two
  runs the press.
- It focuses or scrolls a node its view drew with Effect UI's `HtmlCommand` on an
  `Html.ref`, which Leaf's placement and reveal carry out
  (`runtime/effect-widget.js`, "Effects on its own nodes"). A reveal `HtmlCommand`'s
  options can't express, such as one kept within its strip (`within`), calls Leaf's
  `scrollIntoView` in the component's own Command, which reaches the node through
  `Renderer.Refs` once the draw has committed.

Give each component's generated UI one renderer from first paint through live updates.
When changing it, move its existing generated structure and changing bindings into
that renderer together; an Effect UI child inside a manually updated view leaves
two renderers to maintain. Keep imperative rendering of generated UI only for a
requirement its renderer cannot meet, and record that requirement beside the
implementation. The rendering APIs and retained-node operations are in
`../skills/leaf/references/extending-leaf.md`.
