# Effect UI transition

The plan for moving Leaf's browser runtime onto Effect UI. It holds the goal, what is
left, the maintainer's decisions and how the work runs. What is finished lives in the
code and the commit log: a change that lands takes its item out of this file.
`browser/AGENTS.md`, "Renderers", says how the code is written.

## Goal

Leaf's browser code reads as if it had been designed around Effect UI from the start:

- One Effect UI tree draws the page and everything Leaf adds to it. A plain
  `Layer.effect` service drives what isn't HTML, such as scroll, focus and storage.
- Every fact has one owner and one writer, inside Effect or Effect UI.
- Each change takes out an old owner, so the runtime ends with less logic than it
  started with. Lines of code are a rough measure of that, not the aim.

`dev/leaf-dev effect-census` counts the old forms still in the code, and its `--check`
refuses a change that raises their total.

## Where it stands

One root draws the page and all of Leaf's chrome. The document pass, the stage scheduler
and the separate chrome roots are gone. The floating panel, the comment box, thread
opening and navigation, the margin's cards, comment marks and layout, Versions and
comparing them, page search and the page modes have each been rebuilt whole. Every owner
offers its keys from a view.

`CommentBox` (`annotations/composing/box.ts`) is the comment box's one owner. Its state is
atoms, every gesture that opens or closes the box goes through the service, and a widget's
seat is judged before the box moves there.

## What's left

In order. `leaf-dev effect-census --check` guards the count of old forms. It isn't a list
to work through, since most sites it counts are one read as the user acts.

1. **Unsent words.** One draft store as an Atom that its sync follows
   (`records/drafts.ts`), and one step that settles a sent draft's words or gives them
   back with the error (`host/delivery.ts`). Then opening a rewrite of a message is
   state, not a DOM event (`records/thread/message-edit.ts`).
2. **One reading of the keys**, in place of two and a copy (`dom/keyboard/`), if it's
   still worth its size.
3. **Owners that make themselves**, in place of `application.ts`'s factories: one service
   for going to a question or task; then sending, read marks, undo and Resume writing as
   Layers; letting go without functions handed down.
4. **Arriving.** A reload's arrival returns to its record in one function, a route's waits
   end with its gesture, and the settling window is one fiber.
5. **The margin.** One Mount for paint that stands over the page, and placement as one
   fiber.
6. **Smaller ones, each alone:** a notice's life as one fiber, the panel icon's own Mount,
   Copy as a button component, the live sample as a scoped fiber, tooltips' order.
7. **Back and Forward** on Effect UI's Router, tried on one real page first.
8. **A last look.** For each boundary still standing, name what a user or a package relies
   on it for, and take out any that nobody does. An outside review checks the answer.

## Decisions

The maintainer made these; don't reopen them.

- Package authors get no backward compatibility. A change moves every package, example and
  test in the tree with it. Growing the package interface still needs the maintainer.
- Each area is rebuilt whole, in one change, rather than ported piece by piece.
- State outside Effect is held to strictly: a landing's PR names any it leaves, and why.
- Zero-implementation Effect `Context.Service` tags may live below `records/` in
  `runtimeLayers`; upward implementation imports stay forbidden.
- Host services are plain-method objects built in `Layer.effect` (yielding
  `AtomRegistry.AtomRegistry` and sibling services once, matching `EditorSessions`,
  `Notifications` and `Errors`), rather than Effect-returning methods per synchronous
  helper.
- The root mounts on `<body>`. `<lf-age>` alone keeps a root of its own.
- A package's thread reader draws in the page's tree, never in its own shadow root.
- A reload brings everything back exactly, a discarded tab's included (`prepaint.ts`).
- What runs before the app loads (`prepaint.ts`, `bootstrap.ts`) stays outside it, so a
  page whose script fails can still be read and keeps the user's words.
- Send keeps today's motion (`comment-placement.ts`).
- The published site ships a `<noscript>` fallback in `live-shell.ts`, deferring
  `HtmlServer` and `HtmlHydrate`.

Decisions about one module are in that module's header.

**Not part of this work:** widgets' own Mounts, unless a user meets a fault; the transport
(`host/state-feed.ts`, `host/delivery.ts`), apart from what the list above names; the
algorithms that read the authored page; CodeMirror's editing; the frame pass and the test
harness.

## How the work runs

- Two sessions keep the overview: one for the browser, one for the server and what joins
  them (`notes/effect-server-transition.md`). Each file both need has one owner, agreed
  before a builder starts. Each change gets a fresh builder. Before a builder starts, its
  brief names the Effect or Effect UI form it uses, and the owner that goes. Changes are
  built side by side unless one needs a contract another is still writing, and no two
  builders own one transition.
- Judge a change by the owner, writer or round trip it takes out. Hold a merge only for
  what people meet in ordinary use.
- Answer for growth with `leaf-dev bench`, base beside head. Don't compare designs by
  timings.
- Stop and ask the maintainer when a change would reopen a decision, patch or work around
  Effect, edit the census, leave two owners for one job, weaken a test, reach outside its
  scope, or need a second try at the same fault. `effect-census --check` refuses a rise
  in the total of its classes, and prints what each gained and lost. When a change that
  retires old forms would still raise the total, show the maintainer the counts rather
  than rewriting the new sites into a form the census doesn't count.
- After each $1,500 or so of spend, a fresh reviewer in another harness judges the whole
  effort from the goal, the code and the merged changes, without the overview's own
  verdict. It asks whether Leaf is closer to plain Effect UI, whether anything rebuilds
  what Effect UI already has, and which constraints it would drop. If it finds drift, no
  new work starts until the maintainer decides.
