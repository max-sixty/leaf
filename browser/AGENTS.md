# The page in the browser

This file holds the browser rules that span `browser/` and `packages/`: how pages look
and move, styles and layouts, keeping authored markup intact, widget rules, render checks
and Effect UI renderers.
Runtime-internal ownership, startup and runtime build checks live in `runtime/AGENTS.md`
(which also covers `leaf.js`), and its owner tables in `runtime/owners.md`. Each
module's header owns its local contract, the contracts modules and packages build on are
in `../skills/leaf/references/extending-leaf.md`, and the rules shared with Python are
in root `AGENTS.md`, "Cross-runtime invariants".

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
  - [Layouts, styles and controls](#layouts-styles-and-controls)
- [The browser answers first](#the-browser-answers-first)
- [Authored markup stays intact](#authored-markup-stays-intact)
- [The widget vocabulary stays open](#the-widget-vocabulary-stays-open)
- [Render checks](#render-checks)
- [Renderers](#renderers)

## Leaf's interface

These rules hold for everything Leaf draws: its runtime, its chrome and its bundled
packages. Each section opens with a goal, which
`../skills/leaf/references/extending-leaf.md` ("Interface goals") gives other authors
too, and the specs under it are Leaf's own ways of meeting it. Weigh a case no spec
covers against its goal and `../skills/leaf/SOUL.md`; a change that meets the goal more
simply rewrites the spec and its check. A spec names its check and owner where one
exists. How the owner meets it, and any exception the user chose for one surface, belong
in that owner's header and the check's credit. Which specs should also bind other
authors is still being settled. Desktop is Leaf's primary development focus, but phone
use should still look good. Judge layout at a representative desktop viewport, and also
inspect a phone-sized touch viewport whenever a change could look or behave differently
there — including shared rules with no mobile query, since narrow width, absent hover, and
the larger `--lf-aim-floor` touch target can cause wrapping, clipping, or overlap on a
phone alone.

Every UI option left to the user carries a picture of its result. Whoever hands over or
reviews a UI change both uses it and looks at it (`/developing-leaf`, "Review a UI
change"), with a `/ui-sweep` pass for a theme or shared-control change. Every result a
pointer reaches is also reachable by keyboard and touch
(`runtime/dom/keyboard/AGENTS.md`, "Touch routes"), without a page-level binding per
result: the route is owed to each result rather than each pointer gesture, so dragging a
thread card aside needs none, since Escape also uncovers the passage.

For a change that can alter browser startup (runtime, stylesheets or vendored bundles),
compare base and head (`/developing-leaf`, "Compare checkout versions"). Work added
before the page first shows the server's state says what the user gains and why it can't
wait. A better look, a more immediate answer or a step of the Effect move is gain
enough, since the maintainer weighs how Leaf looks and responds far above the bytes it
loads: take it and report the bytes rather than putting the trade to the maintainer or
building machinery to save them. Saving bytes that don't load before that point doesn't
by itself justify a change.

### The page holds still under the user's aim

A change the user didn't make moves nothing they are reading, pointing at or typing into
(`../skills/leaf/SOUL.md`, "Preserve the user's attention and work"). Every hold costs
code on each later change, so the guarantee is owed to the paths users take often: a
rare path the user takes in at a glance may move what is on screen rather than carry a
mechanism of its own.

`tests/journeys/test_page_holds_still.py` crosses the places the user can be with the
changes that can arrive, and lists the moves the user chose. A new hold rule joins it as
a place, a change or a chosen move rather than as a browser test of its own; a separate
test covers only what those cases don't measure. Check: `tests/shift_watch.js`, whose
header lists what it credits.

- **Controls stay where the user aims.** When activating a control changes a box's
  content, the box grows or shrinks away from the edge it keeps fixed so controls
  between that edge and the changed content stay in place, or the box holds its size
  while the action runs. When the action removes the control itself, the result takes
  the control's place, and a user-requested change may reflow what it replaces with
  motion the eye can follow. A scroll triggered by the action moves the control only to
  bring it completely into view, or when the action itself navigates somewhere. Without
  user input, a box may grow or shrink into empty space, but visible content and
  controls stay put. No hard-to-undo action arrives under a pointer that hasn't moved.
  Revealing UI on hover, focus, or a key never shifts its ancestors or siblings, and
  typing may expand a text field without moving it.
- **Place a box's controls on the edge the box keeps fixed as its content changes**, or
  keep the box's size fixed while those controls act; each box's header specifies that
  edge (`panel/floating-panel.js`, **Opened**;
  `annotations/annotation-overlay/margin-card.js`). When siblings in a bounded box
  share height, cap the outer box so one sibling's growth trades space with the other
  instead of moving the box's opposite edge.
- **Incoming thread updates move visible content only in the thread the user is in.**
  Updates arriving above the viewport are absorbed by browser scroll anchoring, and
  updates below the viewport move nothing on screen. In the thread the user is in, new
  messages draw at once like a chat, scrolling content above their control up by the
  added height. In other visible threads, and for an incoming resolve or reopen of the
  user's own thread, the thread keeps its current display behind a fixed-size notice
  control until a gesture takes the user to it or they return from a hidden tab. Growth
  may move a box's secondary controls, such as Resolve, out from under a resting
  pointer; the draft words the user is writing and their Send button stay put (the
  user's choice). Check: `test_news_just_after_a_press_moves_nothing`. Owners:
  `records/thread/held-news.js`, and `threadsListing` in `panel/threads-controller.ts`
  for the rows of Threads.
- **What the reader reads stays put through re-renders and revisions.** Scroll anchoring
  keeps it, so a render keeps the nodes it doesn't change, and Leaf turns anchoring off
  only while its own motion moves a box. One hold, acting once, keeps what anchoring
  can't. A reading from outside the tab takes that hold around what draws it (the
  document root's flushes, and a package's reader's paint), a surface that changes
  with no reading behind it takes it around that change, and a gesture's handler
  places its own result. Owner:
  `readings/user-place.js`, whose header says what the hold keeps and records the costs
  the user accepted. Checks:
  `test_an_edit_above_the_paragraph_read_holds_it_with_the_reply_box_scrolled_away`,
  `test_a_thread_joining_page_map_above_the_row_the_user_is_on_leaves_it_still`.
- **Nothing Leaf draws moves the page's content.** Pins, marks and runtime controls sit
  over the page and take no space, no rule pads or widens a block for them, and
  annotations read the page's CSS geometry (`readings/content-layout.js`) without
  reallocating it. The floating panel keeps no room either: the page lays out in the
  whole window, the user folds the panel to its Leaf icon where it covers what they read, and
  it folds itself where focus lands on a place it alone would hide (`giveWay`). Readings
  of what the user sees count the panel's box (`dom/geometry.js`, `declareCover`).
  Checks: `test_a_comment_leaves_its_block_as_the_page_wrote_it` and the shift watch.
  Owner: `annotations/annotation-overlay/margin-placement.js`.
- **A box floating over the page grows inside the window**, toward the edge that has
  room, and sending and later growth never scroll the page to make room. Only a freshly
  opened card scrolls, to open clear of its target, and a field in flow, to keep its
  controls in view (`records/thread/reply-landing.js`). Owners:
  `annotations/annotation-overlay/comment-placement.js` and `margin-card.js`.
- **One single tree owns authored markup and widgets.** The server delivers authored
  body markup inside `<template id="lf-source">`, and boot mounts one Effect UI root on
  the parsed `<body>`, drawing the page and, last, `.lf-chrome`, and writing the
  document's head (`head: true`, `runtime/document-root.js`). Each widget
  renders inside a `Seat` that loads its module via
  `Component.lazy` (showing its authored children in an inert `<tag>` while the module
  or initial page data loads) and swaps in the widget once ready.
- **A widget grows with its content** and keeps its visible geometry as its state
  updates. It scrolls inside itself only where its task needs a region kept in view
  while its contents move, or for a live stream, and then declares
  `--lf-holds-height: 1`. Check: the widget quality check `grows-with-content`.
- **Room is held only for what will be drawn.** A state that may never come, such as a
  failed save, shows in a slot already on screen, and the user's gesture makes the room
  it needs. Feedback may repaint a control or change its label, never its size
  (`data-lf-room` sizes a label to its widest words). A control that seats its own
  shortcut badge inside its frame may hold that badge's inline room on screen so revealing
  the key on focus or `m` shifts nothing. Adjacent actions keep their hit areas apart.
- **Shared containers determine control dimensions.** Where several modes share a
  container, as the floating panel's field does, the container sets its size from a
  theme token and each mode fills it; it grows only for content or an explicit action
  such as More room. A one-line control is `--lf-line` tall, plus its frame's padding
  where a field runs to the frame's edges. A control's touch target meets the minimum
  `surfaces.css` sets, but a control that takes its height from its font or that minimum
  changes every container that holds it. Checks:
  `test_whatever_the_field_holds_the_row_keeps_its_line`, `tests/swap_watch.js`.
- **A runtime region whose contents rearrange inside it declares `data-lf-reflow`** on
  the box that owns the space: `text` where its labels may rewrap while its controls
  stay put, `controls` where its own controls may repack inside the stationary box (as
  walk pips in `slot="start"` do when stops join or leave), `append` where it grows only
  at its end. A nested region keeps every guarantee of the regions around it.

### Typed words survive

Words the user has typed are work they haven't sent, so nothing Leaf does takes them
away or moves them out of reach.

- **Typed words stay in their native editor until the user puts them away.** A box
  holding words closes only on a key or press meant to close it, or when its subject
  leaves the document, never on a scroll, resize, timer or server news. Geometry decides
  where the box sits, never whether it exists, and a re-render that replaces the box
  hands its words and caret to the replacement. Checks: `tests/words_watch.js`,
  `typed_box_findings`. Owner:
  `annotations/annotation-overlay/composing/floating-response.js`.
- **Words typed in the page's own fields outlast whatever draws over them.** Where a
  revision, a widget's failure or recovery, or a changed text takes their field away,
  they go back into the field its `id` names now, and otherwise join the page's draft.
  Owner: `records/typed-words.js`, which watches every draw of the page, so no view
  guards against typing in what it replaces, apart from a frame, whose document Leaf
  can't read.
- **A discard can be undone.** Escape, a press elsewhere, and a back gesture save or
  keep an editor's words; only an explicit Discard control discards them through
  `discardDraft`, which ⌘Z takes back. Check:
  `test_a_discarded_draft_edit_comes_back`. Owners: `records/draft-delivery.js`,
  `records/undo.js`.
- **Editing something keeps it where it stood and as it read.** An editor draws the
  value in its display's place and face, every line keeping its position, type and
  breaks, and adds only what editing needs, in room the display already has; where it
  lacks room, the display keeps that room at rest. Checks:
  `test_a_rewrite_keeps_the_message_as_it_stood`, `test_a_draft_edits_where_it_reads`.
  Owners: `records/thread/message-edit.js`, `annotations/composing/text-field.js`.

### A gesture shows its result at once

What the user's act decides by itself appears as they make it, without waiting on the
server (root `AGENTS.md`, "Responsiveness", says which results wait).

- **The result confirms the gesture**: the new content and its Undo, with no notice
  beyond the announcement for a listener. Content only the log can supply waits with
  `aria-busy`, and a busy control fades only after a delay, so a fast answer shows
  nothing. Persistent status text is for a state the user must return to, such as a
  failure, or a quiet resting cue where edits save themselves.
- **The pressed control stays live**: it draws from the same reading, the pending
  gesture included, with no busy or disabled face, and a second press does what it then
  says, such as Undo.
- **A refused or withdrawn gesture gives back what it took.** A refusal restores the
  server's state and says why in the notice seat, a refused send returns its words to
  their box, a withdrawn message or widget action the words it recorded to their draft,
  and undoing a gesture that moved the user, such as resolving a thread, puts them
  back where they were (`records/draft-delivery.js`, `records/undo.js`).

### Controls are few and quiet

Leaf's controls compete with the page's own words for attention, so each earns its place
and takes no more room or emphasis than its task needs.

- **A surface at rest shows only what its task needs**; the Leaf menu holds the rest,
  and symbols are no licence for more controls.
- **A control takes only its own room.** Leaf never reserves a strip, a row or
  full-width padding to seat one small control; the control joins a line already there,
  or a corner its content leaves free (inline shortcut-badge room inside a control's own
  frame follows "Room is held only for what will be drawn" above).
- **A control shows a symbol where a standard symbol for its action exists, and its word
  where none does.** A standard symbol is one readers already know, such as ✕ or ✓; a
  symbol only related to the action leaves the reader guessing, and a tooltip doesn't
  fix that. A control names its action from `ACTIONS` (`runtime/lib/icon-paths.js`), so
  an action shows one symbol everywhere and says its name as its accessible name and
  tooltip. One control whose symbol follows its state replaces a button per state. The
  Leaf menu's rows keep their words, since the user opened the menu to read them, and a
  reaction shows its emoji alone: the maintainer chose to let the user and the agent
  work out what each emoji means.

### Pointing reads; pressing acts

Hovering over a control or value, or moving focus to a control with Tab, shows what
activating it opens or what the value represents, so the user can decide before acting.

- **Tooltips are read-only.** Every tooltip uses one visual style (its name and key
  chips above any detail text) and floats beside its target inside the viewport. It uses
  the UI kit's default side unless a view specifies another, as a view rendering a
  column of rows does. A tooltip shifts no layout, contains no interactive controls, and
  lets the pointer move onto it when opened from a control, phrase, or link (WCAG
  1.4.13). While a tooltip is open, pressing Escape closes it and does nothing else.
  Revealing a block's own controls, such as Copy on a code block, is not a tooltip.
- **A resting pointer opens a tooltip after a short wait; Tab opens it at once**, except
  for link preview cards, which use the hover wait. Focus placed by a command (such as a
  walk's landing, an arrow key, or a closing dialog) doesn't open a tooltip, because that
  place is what the user asked for. Go-to on an age or a message's timestamp opens it at
  once, as Tab does, since the clock time it shows is what the user went there for
  (`go-to-sequence.ts`, `pageAges`). Touch screens
  don't trigger hover tooltips, so information a task requires must appear on the page
  rather than in a tooltip alone. Check:
  `test_a_placed_focus_opens_no_tooltip_and_tab_does`.
- **Show only what the target omits.** A tooltip explains where a link or mark leads,
  expands a compact value, gives a symbol's name and keys, or shows truncated text in
  full. It never repeats what the target or its neighbours already show whole. Figures
  and drawings don't show a visible tooltip name; name a drawing for screen readers with
  `aria-label`, not `title` (check: the `lf-diagram` in
  `test_plain_text_script_bodies_render_unescaped_across_widgets`).
- **The view that renders an element attaches its tooltip** (`runtime/lib/tooltip.js`):
  buttons built with `actionPress` include tooltips automatically, links and rows take
  `tooltip`, and parts of a drawing such as chart points take `placedTip`. An in-page
  link opens the preview card for the target it names, and commented words open the
  preview card for their threads (`runtime/annotations/previews.js`). Non-interactive
  text and buttons not yet drawn by an Effect UI view use a native `title` attribute
  instead. Never put both a Leaf tooltip and a `title` on the same element.

### Visual treatment carries meaning

Each treatment draws the eye, so each marks hierarchy or state, and every difference the
reader sees means something.

- **Contours are solid**; a dotted or dashed line marks a distinct state, such as a drag
  placeholder. One contour shows one control state, a segmented group shares one-pixel
  seams, and a box edged on one side is never rounded. Avoid reflexive cards, tints,
  gradients and soft shadows. Check: `leaf-css/no-rounded-side-edge`.
- **A box inside a frame either meets its edge or stands clear of it.** One that meets
  the edge takes the frame's rounding at the corners they share and is square at the
  others; one that stands clear, by `--lf-clear` or more, keeps its own corners, and a
  mark round by meaning never touches an edge. Boxes joined at seams count as one box.
  Check: the faults `leaf-dev stills` reports.
- **A word about shown material stands outside it**, just above the frame of a capture
  or sample, where it can't read as part of the interface shown.
- **A hover tint waits for a pointer that hovers**, so a tapped control looks like its
  neighbours. Checks: `css-hover-media`, and
  `test_a_tapped_button_looks_like_its_neighbour` for a library's own hover fill.
- **One role, one face**: two controls of one kind look the same ("Layouts, styles and
  controls").
- **A mark's colour says one thing, the same on every surface, and On Me outranks
  threads.** A mark reads its role (`styles/tokens.css`, "Leaf's own marks"), never a
  hue. Where a surface marks or counts what waits on the user, an open anchored thread
  waiting on them counts as On Me, and On Me leads over other threads. Every surface
  paints unread state from one value, so all change together, and marking read never
  moves the user.

### Motion is brief and keeps the user oriented

Motion helps the eye follow a change and costs the user time whenever they wait for it.

- **Nothing the user must read, press or decide waits on a clock.** Motion the user
  waits on stays under 300 ms, and a delay may hide a flicker but never adds a minimum
  spinner time or a staged reveal. `runtime/dom/motion.js` owns the motion gate, easing
  and reduced-motion check, `state.css` answers reduced motion for Leaf's CSS, and
  `--lf-motion-*` tokens set every duration and curve, and a script reads one through
  `runtime/lib/motion-timing.js`. Checks: `leaf-css/theme-motion`,
  `leaf-css/reduced-motion-owner`, `architecture/motion-plays`.
- **How often an act repeats decides whether it moves, not what started it.** What the
  user does in runs, such as stepping through a list or holding a repeating key, shows
  each result at once, since motion would trail every step after the first.
  Finish layout before asking Leaf to scroll. A walk through the current view
  scrolls smoothly so the reader sees which way they went, on the page or
  in a pane. Land immediately where the browser estimates the size of
  offscreen content, and for anything the landing depends on, such as the
  file a draft is about. A quick second key can cut the motion short.
  Keep the intended control in view even if it ends up at a different height.
  Reading steps, other reveals and reduced-motion walks land immediately. A control
  revealed on hover may fade in, and hides at once on leave. Typing never tweens a
  field, its box or a filtered list (check:
  `tests/journeys/test_floating_box_motion.py`). A deliberate change of a container's
  size may tween its edges (`runtime/dom/motion.js`, `tweenMotion` and
  `createHeightTransition`), and the box rests at its natural
  size. Motion that shows where something came from or went plays for a key as for a
  pointer.
- **Post-draw layout readers see arriving content at its final size.** Leaf's place
  holds, send landing and answer placement measure new content in the frame that first
  draws it, so an arrival animation never collapses a node to zero height before those
  readers run. `runtime/dom/motion.js` names those readers, how arrival and container
  motion keep their measurements right, and which tests check them.
- **Animations are restrained and finite, and acknowledge state changes.** The one
  continuous animation is the sheen that marks agent work in progress
  (`@keyframes lf-sheen`), which stops when the work ends and is static under reduced
  motion.
- **The Leaf icon has a personality, and the user is still evolving it.** It answers
  moments with a brief gesture (`MOTIONS` in `runtime/panel/box-motion-controller.ts`),
  and a change that adds a moment the user notices asks whether the Leaf icon should answer
  it (`gesture` in `runtime/transport/notifications.js`).

### A region that must scroll behaves like the document

A region that scrolls by itself splits the reader's place in two, so it moves and is
reached like the page around it.

- **A necessary scroller works like part of the document.** It passes scrolling on at
  its edges, except at a bounded task or a modal. Wheel and touch keep moving through
  content, and pan and zoom need a deliberate control. It has visible bounds and visible
  focus (`runtime/dom/reach.js` paints sticky-header slots and
  continuation marks; native keyboard-focusable scrollers under Leaf's Chrome 132 floor
  supply the Tab route, `browser/browser-support.md`, and a press focuses the innermost
  one under it, `runtime/dom/focus.js`). An object taken out of flow for
  inspection restores the selection and the document position on return. Checks: the
  reach tests; `/ui-sweep` reviews scroll chaining.

## Styles and layouts

Stylesheets apply in cascade layers ranked by whose element a rule styles
(`DOCUMENT_LAYER_ORDER` in `layer.py`; `extending-leaf.md`, "Themes, styling, and Leaf's
chrome"). A widget package's rules name the widgets they style, so a rule several
packages need belongs in the kernel. The page's unlayered rules reach widget controls as
they reach the page's own; the chrome keeps those of up to one class's weight off itself
(`styles/chrome-guard.css`), its root takes only tokens, colour scheme, direction and
language from `body` (`runtime/chrome.css`), and a package restyles the chrome by part from its
`chrome.css`.

### What a style rule costs

A rule costs only the elements it could style, and a write restyles only what it
changes, in every engine Leaf supports. One rule anywhere can break that for the whole
page: a rule filed under no key is tested against every element, and a `:has()` can turn
a local write, such as a hover or a focus move, into a restyle of the whole page or
chrome. Prefer a class that names the targets, or a condition its owner sets on the
styled element or its parent, such as a property a style query reads. The lints that
catch these traps each say why in their comment: `css-selector-subject-key`,
`css-has-typed-subject`, `css-has-sibling-subject`, `css-no-has-focus`,
`css-has-named-anchor`, `css-highlight-keyed`, `css-focus-ancestor-type`, and
`css-from-end-position` (`src/leaf/source/css_lint.py`). No lint catches an explicit
`inherit` of a property that doesn't inherit (`layouts.css`, `--lf-prose-measure`;
`browser-support.md`, "A non-inheriting property taken with `inherit` in WebKit").
Count what each write restyles
with `leaf-dev bench --read count` (`styles`, Chromium's count), and measure Firefox with
`--browser firefox`.

### Layouts, styles and controls

- **The page owns its arrangement**, with a shipped Layout class (`layouts.css`) or its
  own CSS. Leaf owns only what pages and widgets share: the bands, the reading measure a
  Layout sets, and each widget's duty to fill its box, declare its minimum and never
  widen its container.
- **A Layout, a style and a widget never read one another.** A Layout sets where boxes
  go and how large they are, a style sets type, spacing and form as tokens (`base.css`,
  `styles/tokens.css`), and a widget reads only its own box and the theme's tokens, so
  it behaves the same in a Layout as on a hand-written page that gives it the same box.
  Where one must react to another, the owner sets a token describing the box and the
  reader matches it with a style query; a width needs only a size query. A token a
  hand-written page with the same box wouldn't want describes a Layout, not a box.
  Checks: `css-layout-isolation`, `js-layout-isolation`.
- **Responsive queries read the box in `rem` with range syntax.** Layouts and widgets
  query their container (`@container`) rather than the viewport's width, and every
  `@media` or `@container` size query uses font-relative units (`rem` or `em`) and range
  syntax (`width >= 44rem`, `height >= 30rem`) so zoom, text size and nested shells stay
  in step. Viewport width `@media` is reserved for root, chrome and document-face sheets
  that stand outside a single component container (`:root`, `body`, chrome,
  `prose-face.css`); viewport height `@media` stays allowed because `inline-size`
  containers cannot answer height queries. Check: `css-responsive-query`.
- **A control wears its role's face.** Code builds a control by its role (`offerAction`,
  `pressAttributes`, `actionPress`; the roles are `ACTION_FACES` in
  `runtime/lib/control-faces.js`) and never names a face's classes. Only the role's
  rules in `controls.css` draw a press; a difference within a role is a variant the role
  declares, a surface sets only its type and density, and a new role needs a difference
  in the user's task, not in a widget's taste. Checks: `js-controls-by-role`,
  `architecture/press-role`, `test_a_press_wears_its_role_s_face_alone`.
- **Leaf's elements wear only Leaf's names.** A class or data attribute the runtime or a
  package writes starts with `lf-` or `data-lf-`, names `page check` refuses an author,
  so a page's CSS for its own names never reaches Leaf's elements, and a page restyles
  them on purpose through the theme's tokens. The kernel's rules name no class a page
  coins, so a page's own `.button` keeps its author's look; a page's controls take
  Leaf's faces by element where its theme imports them, and the `lf-` classes it may
  write are those a kernel idiom declares. Checks:
  `test_leaf_writes_its_own_marks_under_its_prefix`, `leaf-css/kernel-no-coined-class`,
  `architecture/kernel-selector-boundaries`.
- **A face used twice is a token or a shared rule.** Colours, corner radii, motion
  timings, page-layer `z-index` values and lifts name theme tokens rather than raw
  values or a call-site `prefers-color-scheme`; `eslint.config.mjs` and
  `src/leaf/source/css_lint.py` name the sheets that may declare them. Checks:
  `leaf-css/*`, `css-page-layer-z-index`, `tests/model/test_theme_tokens.py`,
  `test_the_shadow_shade_differs_between_light_and_dark_schemes`.
- **Words share a baseline by layout alone**, by baseline alignment or one face. The
  user chose to leave the gap two centred sizes leave rather than close it with a strut,
  a short line box or an offset, each of which needs rules of its own and stays right
  only while a check measures baselines.

## The browser answers first

A script that recomputes what the browser's layout engine, cascade or focus model
already decides disagrees with it under zoom, subpixel rounding, a transform or the
page's own CSS. Before a module measures, positions, stacks, isolates or tracks
something, find the browser feature that decides it and shape the markup and CSS to
use it:

| Question                                                                   | The browser feature that answers it                                                                                                  |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| How large a box is, including the widest of several labels                 | grid and flex tracks, `min-content` and `max-content`, labels stacked in one grid cell, `data-lf-room`                               |
| Where a box sits relative to another box or its scroller                   | the containing block, sticky positioning, anchor positioning, scroll timelines                                                       |
| Which of Leaf's surfaces paints over which, with the page beneath them all | the top layer, and stacking contexts: the theme's `--lf-z-*` ladder, inside the chrome's root, last in `body` at the largest z-index |
| Whether a box is rendered at all                                           | `checkVisibility`                                                                                                                    |
| Whether a word in a box is drawn                                           | `checkVisibility` of the nearest box, its `content-visibility`, and the word's `visibility` (`readings/passages.js` `drawsWithin`)   |
| Where the reader's place stays as content above it changes height          | scroll anchoring, over renders that keep the nodes they don't change                                                                 |
| Which rules reach an element                                               | cascade layers, `@scope`, and a shadow root as the boundary                                                                          |
| How a widget lays out its parts for the room it has                        | a container query arranging the nodes the view draws once, so focus, folds and scroll stay in them                                   |

Where a feature nearly fits, change what the runtime asks of it, such as where a box
lives in the DOM. A module that answers one of these questions in script, or patches a
built-in prototype or a dependency's internals, names in its header the requirement the
feature can't meet and the case that shows it; without that reason the change doesn't
land. The script answers that exist are `dom/geometry.js` (`seenRect`) and
`readings/user-place.js`. Focus rings take the browser's answer: a control rings by
`:focus-visible`, and a box that shows focus inside it reads that focus with a `:has()`
in its own compound (`css-no-has-focus`).

Feature-detect only what a current stable engine lacks, and name that engine beside the
check (`// Firefox lacks ScrollTimeline.`), so the check goes when the engine ships it.
A test of the behavior behind the check runs in that engine and in one that ships the
feature, since each takes a different branch. Call an API every engine ships directly,
with no fallback. Where an engine draws a page differently but its content stays
readable and its controls work, leave the difference and add no styling to make engines
match. Record gaps in `browser/browser-support.md`.

## Authored markup stays intact

A page author writes ordinary HTML and CSS and expects the live DOM to keep the
structure they wrote. Wrapping, reparenting, reordering, or replacing authored elements
during delivery or at runtime breaks child (`>`) and sibling (`+`, `~`) selectors, makes
the live tree diverge from pre-upgrade and printed HTML, disrupts passage anchors and
scroll surfaces, and forces stylesheets to duplicate rules for authored and wrapped
trees.

Keep authored elements in place wherever CSS or a browser API can achieve the same
result:

- **Place authored elements directly inside `<tag>`.** In a widget `view()`, render
  `drawSource(h, ...)` inside `contents(h, [...])` (`runtime/lib/effect-helpers.js`) so
  authored elements stay direct children of `<tag>` without a widget-added wrapper
  (including a `display: contents` container), as `lf-tabs` and `lf-worktree-diffs` do.
  (`drawSource` still wraps non-whitespace bare text in
  `<span data-lf-authored="text" style="display: contents">` to keep authored text
  distinct from generated siblings.) Use `drawAuthored` only to re-enter the reading
  face inside a generated box that the widget's layout requires.
- **Decorate in place rather than inserting or splitting nodes.** Add attributes or state
  to authored elements through `drawSource(h, node, overrides)`. Use `CSS.highlights` to
  style text ranges without splitting text nodes into generated elements, and place
  controls in chrome with CSS Anchor Positioning instead of inserting buttons into
  authored blocks.
- **Change DOM structure only when the element's job requires it.** Moving a board card
  between columns, projecting structured data into a live view, or rendering a
  syntax-specific source such as math or Markdown requires a different DOM tree. For
  layout, grouping, or visual framing, check whether CSS (`grid`, `flex`, `subgrid`,
  `@container`) or an author-written container gives the same result without altering
  the tree.
- **Words shown away from where the author wrote them keep their markup**: read them as
  `Inline` and draw them with `drawInline` (`runtime/lib/inline.js`).

## The widget vocabulary stays open

Core names a widget only when it is part of how Leaf works (root `AGENTS.md`, "Keep the
layer open"). Each declaration fact's meaning is its `$keys` entry in `registry.json`;
use a boolean only where false has one clear meaning, and otherwise named values. Add a
fact only where Leaf's server or `page check` must act on it without running the
widget's module, and the module can't keep the rule itself. A rule the module can check
as it draws stays in the module, which reports a breach with an `error` event that
`page check --render` shows the author, unless a breach would reach the log or a stored
decision (root `AGENTS.md`, "Leaf's role"). How an element stands before its module
draws is its package's stylesheet's to say. Python reads only the text changes the
registry declares (`verbatim`), so words Python should read belong in the markup.

## Render checks

Run `leaf page check <page> --render` after changing `leaf.js`, a runtime owner, a
widget module, the registry or the theme (`../src/leaf/validation.md`, "Browser
validation"). Put a check on the side that can observe the fact: static validation owns
schema, ids, nesting, passages, event shapes and file readings, and the browser owns
computed layout, composed trees, module writes, focus and replay idempotence.

## Renderers

Leaf's browser code takes one of two forms:

- **Views (Effect UI `Html.component`).** Chrome surfaces (floating panel, thread cards,
  comment box, popovers, dialogs, tooltips) and widget views that construct HTML from
  serializable `Props` and `Model` data. Write these in the idiomatic form Effect UI's
  guides show (`node_modules/effect/ai-docs/src/90_ui/`, indexed in
  `node_modules/effect/AGENTS.md`). Leaf's own code, its earlier ports, and Effect's
  source show how Leaf works now and how Effect is built, not how Effect's users write
  the job. Where one of Leaf's lints refuses a form a guide uses, update the lint rather
  than working around it.
- **Host services (Effect `Layer.effect` / `Layer.effectDiscard`, or one cohesive
  `Mount`).** Services that drive non-HTML browser registries or state (`CSS.highlights`,
  live `Range`, `Selection`, `scrollTop`, `focus()`, storage, history), read or annotate
  post-layout geometry on nodes owned by another renderer (`getBoundingClientRect()`),
  host a third-party DOM engine (CodeMirror, Observable Plot, Pierre Trees),
  or own a lifetime tied to the document or an atom rather than to one rendered HTML
  element. Write these as plain TypeScript `Layer.effect` services (using `FiberMap` or
  `RcMap` for keyed lifetimes and normal mutable state inside the service scope) or a
  single cohesive `Mount` on a widget's box.

Every fact lives in one of these forms: a view's Model, a hosted provider, an Atom, or a
host service's scope. A fact kept in a module-level variable, counter or Map, in a
function one module hands another to capture state and restore it later, or in a DOM
attribute another module reads is state no Effect primitive tracks, so every later
change has to find it and reason about it. Browser-owned state (geometry, focus, caret, scroll) is read where it is needed, inside
the Mount or host service that needs it.

If expressing a module as an `Html.component` forces an empty view (`contents(h, [])`),
live DOM handles in `Model` or `Props` (`strictRef`/`elementRef`), a `Mount` that
ignores its element parameter, or splitting one working widget `Mount` into extra
`Mount`s and `Command`s just to remove local state or refs, write it as a `Layer.effect`
host service or a cohesive `Mount` instead.

Root `AGENTS.md`, "Responsiveness", governs how the transition weighs against speed, and
`../notes/effect-ui-transition.md` holds the transition's milestones, escalation
triggers, and open maintainer decisions.

For views, aim for code that a reader who knows Effect UI recognizes as ordinary Effect
UI. Do not land a port that patches or seams Effect in `build/vendor.mjs`, repeats work
Effect already does (such as a second `Component.lazy` or a readiness gate beside
Effect's own mount order), or keeps an old owner alive beside a new one. Name the Leaf
behavior that requires the seam, then change the design behind that behavior, keep the
module in a `Layer.effect` host service, or put dropping the behavior to the maintainer.
Patch Effect only when users need what the patch buys and no simpler design avoids it.

Leaf keeps a ledger of the places where it works around Effect, so the distance left to
an ordinary Effect UI app stays visible. Each such place opens its comment with
`Works around Effect:` and a one-line title. The lines after it say what Leaf needs, what
Effect does instead, and what would remove the workaround: a filed upstream issue, an
Effect release that carries the fix, or a change to Leaf's design.
`git grep -n 'Works around Effect:' -- ':!*.js' ':!*.md'` lists the ledger, Leaf's edits
to Effect in `build/vendor.mjs` included. An entry is code that departs from Effect's own
form, whether a change to Effect or to Leaf removes it. Code that keeps one of Leaf's
guarantees, such as the state that holds rows still while news arrives, would be
written the same way in any framework, so it gets no entry.

A request to Effect, an issue or a pull request, goes out under the maintainer's name
and costs Effect's maintainers attention, so Leaf sends one only when it is confident
the fault is Effect's. Leaf is often the first to meet a behavior because it uses Effect
in a form Effect's guides don't give, and then the change is Leaf's. So an entry names
an Effect change as what removes it only once the behavior reproduces with no Leaf code,
in an app written as the guides say, on Effect's latest release and on its main branch.
Effect's maintainers work from the request alone, so the request carries that
reproduction, and it joins an existing report where Effect's issues hold one. The
entries that name an Effect change are what Leaf may ask Effect for, and each goes out
once the maintainer agrees.

Before a port is repeated across views, or a layer of Effect, such as its renderer, its
state primitive or its root, is spread across more of Leaf's jobs, carry one interaction
from the user's act through the state it changes to what it draws, and check who now
decides its result and which adapter or owner the port removed. A layer spread while the
old owners keep deciding leaves an adapter between them that a later step has to remove.

Every widget with a module, bundled, packaged, or page-local, is its declaration plus an
Effect UI component exported as `default` from `defineWidget(tag, component, options)`
(`runtime/effect-widget.js`); one that draws nothing has no module, and `drawNodes`
sets its declared marks on the element. Leaf draws the document from one Effect UI root
on `<body>` (`runtime/document-root.js`), drawing the page and, last, `.lf-chrome`.
`runtime/records/leaf-root.js` and `runtime/readings/authored-tree.js` supply the page's
source, and each widget's `Seat` (`runtime/host/widget-seat.js`) places the module's
component as a `Component.lazy` child, which draws the widget's own `<tag>` from what the
seat computes for it (`drawRoot`, `runtime/readings/widget-primitives.js`: authored
attributes, declared marks, and `data-lf-rendered` or `data-lf-failed`). While the module
or initial page data loads, the seat's loading view draws `<tag>` inert, showing its
authored children, and where the module or the widget's code fails, its failure view
draws `<tag>` with the failure beside them. Every
widget draws in the page's document beside what the author wrote, so a reader that takes
the author's blocks, headings or words from the document asks `authorWrote`
(`runtime/base/ui-marks.js`). Leaf's remaining imperative chrome surfaces are moving
into the document's Effect UI tree one whole subsystem at a time
(`../notes/effect-ui-transition.md`): a surface becomes a component composed under
`ChromeRoot`, with its state in its `Model` or in atoms, and the imperative owner that
drove it is deleted in the same change. Do not add a site of any class
`uv run leaf-dev effect-census` counts (`effect_census.py`'s header defines each); its
`--check` refuses net growth in any class and prints added declarations offset by
removals so reviewers see swaps. Fix an unported surface in its existing owner, or move
that surface into its parent
component if the fix would otherwise add a bridge. Each component keeps one renderer
from first paint through live updates, and imperative rendering of generated UI stays
only where Effect UI cannot meet a requirement, recorded beside it.

A port, the change that moves one view to Effect UI, is worth making because it brings
Leaf closer to drawing everything one way. It leaves the view no harder to work on, and
a port that can't meet these rules stops before it lands and its author raises it with
the maintainer:

- **A port deletes the view it replaces, and retires any interface name it leaves
  unused**, such as a `widget-api.js` function or protocol event whose last use it
  drops. It takes Effect and Effect UI modules from Leaf's bundle
  (`build/entries/effect-ui/entry.mjs`).
- **A port names in its commit what it made easier** to build, verify or maintain. It
  pays the form's own scaffolding (the Schemas, and the Command, Subscription or Mount
  each effect's lifetime needs) and adds no state, branch or mechanism the old view
  lacked unless its commit names what that gives the user. How simply the form is
  written is settled once, in `defineWidget` and this guidance.
- **A port writes its view the idiomatic Effect UI way**, and answers for speed as root
  `AGENTS.md`, "Responsiveness", says: its `leaf-dev bench` run, base beside head, reads
  a page full of its widget and, where the view's input work grows with what one widget
  holds, a page that grows one widget's content, and drives the input whose work grows.
- **A widget draws its own `<tag>`** with `drawRoot` and its view directly inside it
  (mark generated chrome `data-lf-gen="1"` where CSS reads it), and places authored
  `Source` children as "Authored markup stays intact" describes. Leaf's attributes on
  `<tag>` (`data-lf-rendered` or `data-lf-failed`, declared scalar `value`-record
  attributes, the key scopes Leaf names there) come with the root `drawRoot` hands the
  view; the widget writes its own attributes, class, style, handlers and Mount on it, and
  keeps other state on its drawn elements. An event a package documents for page
  scripts goes out from `<tag>` through a Command of the widget's own. A shadow root
  stays only where a third-party library draws into one of its own inside a `Mount`
  (`shadowStage`).

A component's effects are values its `init`, `update`, `subscriptions` and view return,
so a Story or Scene sees each one. `init`, `update` and `view` read no DOM node, renderer
or cache: `Seat` passes `widgetProps` (`runtime/effect-widget.ts`) plus each declared input's
reading (`InputReading`) derived from `Source`, `WidgetState`, `Kept`, `Views`, and
`Output`, and
reads of Leaf's page atoms run through `h.queries` (or `readWork`/`readThreads`/
`sourceById` over `Source` ids). What the component can derive from its props and Model,
it derives where it reads them, and a message carries only what `update` decides.
`extending-leaf.md`, "Connection and Effect lifetimes", owns the choice between a
reactive query, a Subscription and a Mount. In Leaf:

- An act done once is a Command that `init` or `update` returns: one of Leaf's services
  for an act beyond the component's own nodes (`runtime/effect-widget.js`, "Services"),
  `HtmlCommand` on its own nodes, or else its own `Command.make` calling Leaf's
  functions, such as `holdPlace` or `focusDestination`, on them. A service standing for
  such a function would be a second name for it.
- A value a widget publishes to sibling consumers by `id` is reported to its `Seat` via
  `WidgetOutput` (`outputs` in `registry.json`), and shared state inside a subtree uses
  Effect UI `shares` / `reads` / `$.send` / `collects`, never a custom element property
  or synthetic `CustomEvent`.
- A Mount acquires what it needs, follows its args (`changes`) and releases what it
  holds when the view stops issuing it, all in its own scope, never in a table keyed by
  node. It acts on its nodes through Leaf's functions, tells `update` only what `update`
  decides, keeps no copy of the Model, and builds no node the view could draw. To ask a
  Mount for an act only it can do, name a target in its args, which `update` keeps in
  the Model: a newer target replaces one the Mount hasn't reached, equal targets reach
  it as one, and the component's header says how a repeated, newer or already-standing
  target behaves (Effect UI's "Who owns the state",
  `node_modules/effect/ai-docs/src/90_ui/05_state/LLMS.md`).
- The view draws what its nodes say from props and Model, leaving Leaf's marks, such as
  `data-lf-mark`, to Leaf. A native disclosure's fold is the browser's, and
  `data-lf-open-key` keeps it for the tab, unless the Model draws from it (as Expand all
  does): then the view binds it with `.open()`, follows `toggle`, and keeps it with
  `Kept`. A registration Leaf needs on a node the view drew runs from a Mount on
  that node (`beforeCommit` where it must precede the draw's focus), as Page Map's
  `PresentRow` does.
- The view's handler (`on`), where it has the payload and timing the event needs, or a
  reported key row sends a message and decides nothing else, apart from filtering the
  event and cancelling its default. A widget reports its key rows with `withKeys` and
  its margin entries with `Contribute` (`runtime/effect-widget.js`), and a chrome view
  reports its key rows with `KeyScopeRows` or `KeyScopeHere`
  (`runtime/dom/keyboard/key-scopes.js`); `runtime/dom/keyboard/AGENTS.md`, "Scopes and
  places", says which keys a focused text field or option keeps, and
  `extending-leaf.md`, "Commands and keyboard routes", which of a button and its key row
  runs the press.
