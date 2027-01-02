# The page in the browser

These rules hold for everything Leaf draws: the runtime, its chrome and the bundled
packages. They settle choices that `../skills/leaf/SOUL.md` leaves open in browser code;
weigh a case they don't cover against `SOUL.md`. If you find a simpler way to meet a
rule's goal, take it, and update the rule and its check in the same change.

Read the header of a module before you change it. The runtime's rules for state, owners
and startup are in `runtime/AGENTS.md`, the keyboard's in
`runtime/dom/keyboard/AGENTS.md`, and the package contract in
`../skills/leaf/references/extending-leaf.md`. A stylesheet needs no build.

## Leaf's interface

Look at a visible change on a desktop viewport and on a phone-sized touch viewport
before you hand it over (`/developing-leaf`, "Review a UI change"). Desktop comes first,
and a phone should still look good. Check the phone even for a style with no media
query, since narrow width, missing hover and the larger `--lf-target-min` can wrap, clip
or overlap there alone. Where you leave a UI choice to the maintainer, including in a
pull request's description, show a picture of each result.

Code that runs before the page first shows is worth its bytes where it makes the page
look better or respond sooner, or completes a step of the move to Effect. Land it
without asking the maintainer first, and without building something to save the bytes.
Report the bytes, base beside head (`/developing-leaf`, "Compare checkout versions").

### The page holds still under the user's aim

On the paths the user takes often, nothing they are reading, pointing at or typing into
moves because of a change they didn't make, apart from earlier messages in the thread
they are in and the secondary controls named below.

- **Controls stay where the user aims.** A press, hover, focus or key moves neither the
  control under it nor that control's neighbors. `runtime/readings/user-place.js`
  (`holdSetting`) keeps this for a setting the page's author wrote, whatever the page's
  code does. A box grows away from the edge its controls stand on, or keeps its size
  while its controls are in use. Where pressing a control removes it, the result may take
  its place, as the next thread's Resolve does after a Resolve. Nothing hard to undo
  arrives under a pointer that hasn't moved.
- **Room is held only for what will be drawn.** Something that may never come, such as a
  failed save, takes over a place that already shows something else, so no blank room is
  kept for it. A control does keep room at rest for what it will show itself, such as
  its longest label (`data-lf-room`) or its key badge, so its size never changes.
  While an on-screen keyboard is up, the room it leaves belongs to the words being
  written, and a notice that stands until it is answered shows once the keyboard has gone.
- **Shared containers determine control dimensions.** Where several modes of a surface
  share a row or a field, a token sets the height of that row or field (`--lf-control-height` for
  one line), and each mode fits in it, whatever its font size.
- **Incoming thread updates move visible content only in the thread the user is in.**
  There a message draws at once. What they read stays, and the reply box moves down by
  the message's height. If they have done nothing since they sent, the page, or the
  panel's view, then scrolls by the least that shows the answer and the reply box. While
  they are in the reply box, or have left a draft in it, it stays instead, and the
  earlier messages move up. Any other thread on screen stays as it is until the user goes
  to it, and shows a notice of fixed size that news is waiting. As a thread grows,
  secondary controls such as Resolve may move out from
  under a resting pointer, but the words being written and their Send may not
  (`runtime/records/thread/deferred-updates.js`).
- **What the reader reads stays put through re-renders and revisions.** A field they
  type in or a control they are on stays put instead, and the words above it move. In a
  comment box or a thread's card, what the comment or thread is about (words, a widget
  or a shape) stays put too. Through a revision, so do words they have selected, unless the
  page is at its top, where its title stays in view. The browser's scroll anchoring keeps
  the place through a re-render, so a draw keeps the nodes it doesn't change. Where
  anchoring can't,
  `runtime/readings/user-place.js` does through a re-render and
  `runtime/readings/reading-place.js` through a revision or a change of layout. Add no
  such scroll beyond `meetRow` (`packages/diff/widgets/lf-diff.ts`) and `restoreScrollTop`
  (`runtime/records/thread/answers.ts`).
- **Nothing Leaf draws moves the page's content.** No pin, mark, control or panel pads,
  narrows or re-wraps the page's blocks. The page lays out in the whole window. The
  floating panel may cover text, and the user folds it where it does.
- **A box floating over the page grows inside the window**, toward the side with room.
  Neither its growth nor a send scrolls the page. Opening a card may scroll the page, to
  stand the card clear of its target. On a phone, a thread opens at the end of the window
  its subject isn't in, and reaches no further than the subject
  (`runtime/panel/thread-place.ts`); tapping a passage in the middle band shifts it to the
  top so the thread opens with comfortable room.
- **A widget grows with its content.** It scrolls inside itself in two cases: for a live
  stream, and where the user's task needs an area to stay in view while its contents
  move. In both it declares `--lf-holds-height: 1`, which says the fixed height is meant.

### Typed words survive

- **The record is what was typed.** A Markdown field draws formatting over the user's
  words, and the log holds what a plain text box would, the spaces and lines at either
  end included. `../libraries/markdown-editor/PRINCIPLES.md` holds the editor's principles, this
  one's exceptions among them. Read it before you change what the field draws or what a
  key or a press does in it.
- A box that holds the user's words closes only on a key or press meant to close it, or
  when its subject leaves the document. A scroll, resize, timer or incoming news never
  closes it.
- Words typed in a field the page's author wrote outlast whatever draws over them:
  `runtime/records/typed-inputs.js` puts them back, so a view redraws without checking
  whether the user is typing there. A field that a widget or Leaf's chrome draws gets no
  such help. Its owner keeps the words and hands them, with the caret, to whatever
  replaces the field: a widget through `Draft` or `Kept`, Leaf's own boxes
  through the draft's editing session (`runtime/records/editor-sessions.js`).
- **Editing something keeps it where it stood and as it read.** An editor shows the
  words where the display showed them, in the same type and with the same line breaks,
  and adds only what editing needs.

### A gesture shows its result at once

- The result is the confirmation: the new content and its Undo, with no message that it
  was sent or saved beyond the announcement a screen reader hears. Use status words in
  two cases: for a state the user must come back to, such as a failure, and as a quiet
  cue at rest where edits save themselves.
- **The pressed control stays live** while its gesture travels, neither disabled nor
  shown as busy, and a second press does what the control then says, such as Undo. A
  double click is one press. A Send that waits for the user's own picture to upload has
  sent nothing yet, so it does show as busy.
- **A panel, dialog or popover stays open over a press that changes a setting it
  shows**, such as Turn on inspector in About this page or Compare in Versions, and the
  control then shows the new state. It closes on a press that takes the user out of it:
  to a place on the page, to a mode that changes what a press there does, such as Draw,
  or to another surface. A list opened to pick one thing, such as a reaction, closes on
  the pick.
- **A widget's Undo takes back only the act it stands beside** (the maintainer's choice),
  as a decided suggestion's does. ⌘Z and the Leaf menu take back everything else, so no
  other control, such as Reset, turns into an Undo.
- **A refused or withdrawn gesture gives back what it took**: its words return to their
  box, a refusal says why, and undoing a gesture that moved the user takes them back to
  where they were.

### Controls are few and quiet

- **The user knows Leaf.** Use the mark Leaf already has for a state, leave out words a
  second use would make unnecessary, and put no explanation ahead of what it explains,
  even where first-time readers do better with them.
- Only what concerns the whole page goes in the Leaf menu, whose rows name each action in
  words.
- **A control shows a symbol where a standard symbol for its action exists, and its word
  where none does.** A symbol that is only related to the action, such as a speech
  bubble for answering a question, leaves the reader guessing, and a tooltip doesn't fix
  that. `ACTIONS` (`runtime/shared/symbols.js`) gives each action its one symbol and
  name. An action with two states is one control whose symbol changes with the state. A
  reaction shows its emoji alone, with no word or tooltip for its meaning: the
  maintainer chose to let the user and the agent work out what each one means.

### Pointing reads; pressing acts

Pointing at a control, or reaching it with Tab, shows what pressing it does.
`runtime/shared/tooltip.js` draws every tooltip, a `title`'s included
(`runtime/readings/title-tips.js`), and its header says when one opens. None opens where
focus reached the control by a walk (`q` and the other keys that step through the page),
an arrow key or a closing dialog, since the user asked to be there rather than what the
control does. Touch has no hover, so what a task needs is on the page and never in a
tooltip alone.

- **What does need explaining is said where the user points or presses.**
- **Show only what the target omits.** A tooltip never repeats words already in view. A
  drawing gets its name from `aria-label`, since a `title` is a tooltip.

### Visual treatment carries meaning

- Every border, tint, line and color marks hierarchy or state. Leave out cards,
  gradients and shadows that mark neither.
- **A dashed or dotted line never draws the eye** (the maintainer's choice). It suits a
  place that holds nothing, such as a missing picture's. Something to look at wears a
  solid line, a wash or a colored ink, or the rest fades, as what a playground's preset
  leaves out does while the user points at it. Forced colors draw every line in one
  color, so there a dash can tell two states apart.
- **No block wears a colored rule down its left side.** The stripe reads as decoration
  and leaves the reader to guess what it marks. A block that has to stand apart uses its
  frame, its ground, its spacing or a word, and a state it shows doesn't rest on color
  alone. Leaf's margin bars (`runtime/features/margin-bars.ts`) are no such rule: they
  stand in a lane beside the block that Leaf keeps to show whose move it is and what
  changed, and each leaves once that is settled. Widgets draw nothing in that lane. A
  line that draws structure stays, such as a quotation's rule, a tree's branches, a
  patch's gutter, a divider between columns, the current row's mark in a menu or the
  tick that stands a label at its time on an axis.
- **A box inside a frame either meets its edge or stands clear of it.** One that meets
  the edge takes the frame's rounding at the corners they share and is square at the
  others. One that stands clear does so by `--lf-clear` or more.
- **A word about shown material stands outside it**, just above the frame of a capture
  or sample, where it can't read as part of what is shown.
- **Copies of one part look the same.** Where they differ, all take the look the
  maintainer picked for any of them. Where they picked none, draw each look where it
  stands and give every copy the better one, without asking them; being commoner doesn't
  make a look better. A place keeps a look of its own only for a reason that would hold
  in a new place too, as a button in a framed bar has no frame.
- A mark's color says whose it is, the same on every surface: green is the user's, and
  finished work is muted (`styles/tokens.css`, "Leaf's own marks"). Where one mark
  stands for several things and one of them waits on the user (Questions), such as a
  question to answer, the mark shows that rather than unread replies.
- **A symbol in the margin gives the user something the page isn't showing there** (the
  maintainer's rule). A press opens it, such as a thread or a change's old words, or
  acts, as Accept does, or the symbol itself says it, such as what the agent is working
  on. A place where a symbol would add nothing has a margin bar alone, as a question
  waiting on the user does, or no mark.
- **A mark of work in progress is clear at a glance** (the maintainer's criterion). The
  user looks for a fraction of a second, too short to see a slow change. So any one
  instant of the mark, its faintest included, tells it from an idle mark and from an
  unread dot. Motion may add to that, and never carries it alone. What sets it apart is
  its light, never its size: the mark with its light looks as large as the marks it
  stands among, and no larger (the maintainer's criterion too).

### Motion is brief and keeps the user oriented

- **Motion shows the reader where the page went.** A reading step (`d`, `u`, `j`, `k`) or
  a walk to another place on the page scrolls smoothly, so the reader keeps their line
  and sees which way they went. Where the page stays put and the user steps in runs, as
  through a timeline, a card's threads or a diff's folds, each step shows its result at
  once.
- **A change reads as one motion, or happens at once.** Where one part travels, no part
  beside it jumps, whether in place, size or strength, since a jump spoils the motion
  beside it. What leaves starts to fade in its first frame and is gone first, while what
  takes its place settles. Take a motion's curves and times from an established system,
  such as Material's, rather than asking the maintainer to tune them. What leaves a
  row or a list gives its room back as it goes, as `foldBlock` (`runtime/dom/motion.js`)
  and a walk's finished pip (`styles/floating-panel.css`, `.lf-stop-left`) do, and the
  layout carries the rest. A still can't show a jump. `leaf-dev probe --animations` lists
  each part that jumped to its place beside one that moved (`jumps`), and the frames of a
  slowed film show one in size or strength
  (`.claude/skills/developing-leaf/references/recordings.md`).
- Motion the user waits on stays under 300 ms. A result shows as soon as it is ready: a
  waiting indicator may be delayed, but never stays up for a minimum time. Typing never
  tweens the field, its box or a list it filters.
- **The mark on a set's chosen one travels to the choice the user presses**, where the set
  opts in (`data-lf-one-mark`, experimental), as choosers, strips of tabs and Fleet's
  list do, and on a page's own segmented radios, also where the user presses a preset or
  Reset that chooses for them. The press's own result draws at once, so the user doesn't wait on the mark. A
  choice that changes any other way, as by a stepping key, shows its mark in place.
- An arriving message has its full height in its first frame, since the code that keeps
  the user's place measures it then (`runtime/dom/motion.js`).
- An animation ends by itself. Only a mark of work in progress runs on while the agent
  works, and stops in a page out of sight: the sheen over working words, the icon's midrib
  sap pulse, and the halo, which stands once for each thing in hand and pulses in a way
  that a list of them can carry all day (`styles/components/controls.css`, "The halo").
  `leaf-dev bench-idle` measures what these marks cost in Fleet on a phone.
  Script plays motion through `motion` (`runtime/dom/motion.js`), which answers the
  reduced-motion setting.

### A region that must scroll behaves like the document

A region with a scroll of its own shows its bounds and its focus. At its ends it passes
the wheel and touch on to the page, except in a modal or a region that is a task of its
own, such as a workspace's pane or the floating panel's open view. Zoom and pan take a
deliberate control, so the wheel over a drawing goes on scrolling the page.

## Styles and layouts

`wt lint` refuses raw values for colors, radii and durations, viewport width queries, a
sheet that names a Layout's class outside `layouts.css`, a control built without its
role, and selectors that make the browser restyle elements they don't match.
Each message says what to write. The rest is yours to weigh:

- A rule that several packages need belongs in the kernel's sheets, never in one
  package's sheet that the others borrow from.
- **A control wears its role's face.** Code builds a control by its role
  (`runtime/shared/control-faces.js`). The look of a role, pressed or at rest, changes in
  that role's rules in `controls.css`, for every surface at once or as a variant the
  role declares. A surface's own sheet sets only type and density, and doesn't change
  the pressed look by setting a variable on a container.
- **Leaf's elements wear only Leaf's names**, `lf-` classes and `data-lf-` attributes,
  so a page's CSS for its own names never reaches them. The kernel styles no class a
  page coins.
- **A Layout, a style and a widget never read one another.** Where one must react to
  another, the one that changes sets a token describing the box, and the one that reacts
  matches the token with a style query. A widget reads only its own box and the theme's
  tokens, so it behaves the same on a page with no Layout.
- **Words read together share a baseline.** A row that holds words in more than one size
  sets `align-items: baseline`, as the shared row does (`controls.css`, `.lf-row-main`),
  since centering leaves the larger about a pixel lower. Leaf's symbols center themselves
  in such a row, and a dot, a count or a symbol's button there takes `align-self: center`.
  Beside words that wrap, each takes `align-self: start` to stay with the first line. A
  row taller than its words takes the difference as padding, `(height - 1lh) / 2`. Close
  no gap with a strut or an offset, which stays right only for the sizes it was measured
  at. `leaf-dev stills` lists each pair of words that a change leaves apart.
- An explicit `inherit` of a property registered with `inherits: false` makes any style
  change on the parent restyle all its children. Register the property to inherit, and
  reset it where it shouldn't reach (`layouts.css`, `--lf-prose-measure`).

`leaf-dev bench --read count` counts what a write restyles.

## The browser answers first

The browser's layout, cascade and focus already decide a great deal, and a script that
works it out again gets a different answer under zoom, a transform or the page's own
CSS. Before a module measures, positions, stacks or tracks something, find the browser
feature that decides it: grid and `min-content` for the widest of several labels, sticky
and anchor positioning for a place beside another box, the top layer and the `--lf-z-*`
ladder for what paints over what, `checkVisibility` for whether a box is drawn, scroll
anchoring for the reader's place, a container query for a widget's own arrangement.
Where a feature nearly fits, change what the runtime asks of it, such as where a box
stands in the DOM.

A module that still answers such a question in script, or patches a built-in prototype
or a dependency's internals, names in its header the requirement the browser's own
feature can't meet and a case that shows it. Without that reason the change doesn't
land.

Where every current engine ships an API, call it directly, with no fallback.
Feature-detect only what a current engine lacks, name that engine beside the check, and
test the behavior in that engine and in one that has the feature. Where an engine draws
something differently but the content stays readable and its controls work, leave the
difference and record it in `browser-support.md`.

## Authored markup stays intact

The author's CSS, anchors and printed page all rely on the structure they wrote.

- The author's elements stay direct children of the widget's tag, unwrapped and in
  order, and their text nodes stay whole. Arrange them with CSS, add attributes through
  `renderSource(h, node, overrides)`, and highlight words with `CSS.highlights`. Change
  the structure only where the element's job is to change it, as when a card moves
  between a board's columns or Markdown is drawn.
- Words shown away from where the author wrote them keep their markup, such as code and
  emphasis: read them as `Inline` and draw them with `renderInline`
  (`runtime/lib/inline.js`).
- Widgets draw in the same document as the author's elements, so code that collects the
  page's blocks, headings or words asks `isAuthoredNode` (`runtime/base/ui-marks.js`) of
  each.

## The widget vocabulary stays open

Declare a fact in the registry only where Leaf's server or `page check` must act on it
without running the widget's module. When a module can see an author's mistake as it
draws, it reports the mistake with an `error` event, which `leaf page check <page>
--render` shows the author. Declare the fact and have the server refuse the mistake only
where it would otherwise reach the log or a stored decision.

Run `leaf page check <page> --render` after changing the runtime, a widget's module, the
registry or the theme.

## Renderers

Leaf draws the page and its chrome from one Effect UI tree (`runtime/document-root.ts`).
Older owners outside the tree still hold some of the chrome's state and decide some of
its presses; `../notes/effect-ui-transition.md` lists what was left as it is. The goal is
code that a reader who knows Effect UI recognizes as ordinary Effect UI.

**Form.** Effect UI's guides say how a job is written
(`node_modules/effect/ai-docs/src/90_ui/`, indexed in `node_modules/effect/AGENTS.md`).
Leaf's own views and earlier ports show how Leaf works now and are no model for new
code. Where one of Leaf's lints refuses a form a guide uses, change the lint.

- Code that draws HTML is a view, an `Html.component`.
- Code is a host service if it drives a browser feature (`CSS.highlights`, ranges,
  selection, scroll, focus, storage, history), measures nodes another renderer owns, or
  lives as long as the document or an atom. Write it as a `Layer.effect` that keeps its
  state in its own scope, with `FiberMap` or `RcMap` for lifetimes by key.
- A third-party DOM engine is one `Mount` on the widget's box.
- An empty view (`contents(h, [])`), live nodes in a Model or props, and a `Mount` that
  ignores its element are signs of a host service written as a component.

**State.** Every fact lives in a view's Model, a provider (`Component.provide`), an Atom
or a host service's scope. Never keep one where no Effect primitive tracks it, such as a
module-level variable, counter or Map, a function handed to another module to save and
restore state, or a DOM attribute another module reads. Geometry, focus, caret and
scroll are read where they are needed, inside the `Mount` or host service that needs
them.

**Effects.** `init`, `update` and `view` read no DOM, renderer or cache, and return each
effect as a value, so a Story or Scene sees it.

- An act that runs and finishes is a Command: one of Leaf's services (`LeafServices`,
  `runtime/host/leaf-services.ts`), `HtmlCommand` on the component's own nodes, or one
  of the view's own.
  - Where the act only touches the DOM, that is a `Command.make` whose body calls
    Leaf's function directly, since a service that wraps the function is a second name
    for it.
  - Where it only sets an atom, it is the `set` that `UiAtom.share` gives.
  - Where it reads or writes more of Leaf's state, it is a `Command.Service`, whose
    `toLayer` yields the services it needs and `AtomRegistry.AtomRegistry`, since
    `Command.make` can require only the framework's own. One such service takes all of
    a view's acts that report nothing back, with the act in its args; an act that
    answers with its own message gets its own.
- Where a drawn node must be measured, registered or held, a `Mount` on that node does
  it. No module outside the view finds the view's nodes or writes to them.
- A `Mount` keeps what it holds in its own scope, copies nothing from the Model and
  writes nothing the view could draw, such as a label's "5m ago". Where only a `Mount`
  knows something, such as where a library drew a point, keep the target you are asking
  about in the Model, pass it in the `Mount`'s args, and have the `Mount` answer with a
  message. Decide how the `Mount` handles a repeated target, and a newer one that
  arrives before it has answered. A Command never reads the answer from the `Mount`
  through an event, a ref or a table.
- A view's handler, or a key row the view reports (`withKeys`, `KeyScopeRows`), only
  sends a message, and `update` decides the rest.

`extending-leaf.md` says how a widget keeps folds for the tab, publishes a value to
other widgets and reports its keys.

**Moving a surface.** Move a whole surface in one change, and delete the owner, the
adapter and the interface names it replaces. Before you do the same to another surface,
follow one interaction from the user's act to what it draws, and check who decides its
result now and which owner is gone. Don't draw more surfaces from Effect UI while their
old owners still decide what a press does. Add no mechanism the old surface lacked
unless the commit says what it gives the user. Fix a fault in a surface that hasn't
moved in its existing owner, or move the surface. `dev/leaf-dev effect-census
--check` refuses a rise in the total of the imperative forms it counts.

**Working around Effect.** Where Leaf relies on something Effect doesn't do, first
change Leaf so that it no longer needs it, or ask the maintainer whether to drop the
behavior. Patch Effect (`build/vendor.ts`) only when users need the result and no
simpler design gives it. Where a workaround has to stay, open its comment with `Works
around Effect:` and a one-line title, then say what Leaf needs, what Effect does instead
and what would remove the workaround. `git grep 'Works around Effect:'` lists them. Code
that keeps one of Leaf's guarantees, and would be written the same way in any framework,
is no workaround.

What removes a workaround is a change to Leaf unless the fault is Effect's own. Only a
fault that reproduces with no Leaf code, in an app written as Effect's guides say, on
Effect's latest release and on its main branch, justifies naming an Effect change or
drafting an issue. A request to Effect goes out under the maintainer's name: it carries
that reproduction and waits until the maintainer agrees.
