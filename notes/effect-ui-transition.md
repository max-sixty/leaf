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
opening and navigation, the margin's cards and layout, Versions, page search and the page
modes have each been rebuilt whole.

`CommentBox` (`annotations/composing/box.ts`) is the comment box's one owner. Its state is
atoms, every gesture that opens or closes the box goes through the service, and a widget's
seat is judged before the box moves there.

## What's left

In order. (`leaf-dev effect-census --check` stays on as a guard against raising the
count, though the census makes a poor list to work through because most sites it counts
are one read as the user acts.)

1. **The served state's contract and its arrival.** Make `receiveState` and
   `runSerialized` (`host/state-application.ts`) Effects that their callers yield (and
   fork an accepted answer's state application in `Delivery`'s scope so it does not hold
   up the next send), then write the served state's shape as canonical Effect Schema in
   `server/serving/served-state.ts` and retire `server/serving/state.schema.json`.
2. **Where a press takes the user.** Resolve and `⌘Z` land in the Command that pressed
   (built, `#12203`). Then one step settles a sent draft's words, or gives them back
   with the error (`records/draft-delivery.ts`, `host/delivery.ts`). Then the draft
   store is an Atom and its sync follows it (`records/drafts.ts`). Then opening a
   rewrite is state, not a DOM event (`thread/message-edit.ts`).
3. **The keyboard.** Every owner reports its keys from a view, and `outside-keys.ts`
   goes (built). Then one reading of the keys, held as an Atom, if it's still worth its
   size.
4. **Owners that make themselves**, in place of `application.ts`'s factories: one
   service for going to a question or task; read tracking, sending, undo and Resume
   writing as Layers; letting go without functions handed down.
5. **Comparing versions.** The comparison is one reading, and each panel list draws its
   own Tab stop (built). Then the settling window as one fiber, and a route's waits that
   end with its gesture.
6. **Startup.** A reload's arrival returns to its record in one function.
7. **The margin.** Comment marks are one host service, and the rail tells the layout
   what it drew (built). Then one Mount for paint that stands over the page.
8. **Smaller ones, each alone:** Copy as a button component, a notice's life as one
   fiber, the live sample as a scoped fiber, tooltips' order, the panel icon's own
   Mount.
9. **Back and Forward** on Effect UI's Router, tried on one real page first. Effect
   4.2.2 has what it waited for (`#12202` moves Leaf to it).
10. **A last look.** For each boundary still standing, name what a user or a package
    relies on it for, and take out any that nobody does. An outside review checks the
    answer.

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

**Waiting on an Effect release after 4.2.1:** Back and Forward stay in
`records/history.ts` until it ships `Effect-TS/effect#11909`. It also brings `#11584`,
`#11760` and `#11931`; `#11759` is still open.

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
