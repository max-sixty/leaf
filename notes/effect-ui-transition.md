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

In order.

1. **Module state, service lookups, and `atom-read` sites.** Replace the module-level
   `let` state left (Design mode's tags are `tags` and `queueTags` in
   `annotations/design.ts`), unscoped registrations, `getService()` lookups, and
   imperative `atom-read` sites, which `leaf-dev effect-census` lists by file. A read
   that something drawn or kept depends on becomes a derived Atom, a view's read or a
   Subscription, and the copy it kept in step goes. A read taken once, as the user acts,
   becomes `registry.get` in the service that does the act. Renaming a read without
   taking out what it kept in step doesn't count.
2. **Remaining `application.ts` factories.** Move any remaining synchronous controllers
   into `Layer.effect` only when their internals are rebuilt.
3. **The served state's contract and its arrival.** Write the served state's shape as
   Effect Schema in the server and generate the browser's types from it, so the
   hand-written `server/serving/state.schema.json` goes once its remaining Python
   readers (`src/leaf/` and `dev/leaf_dev/docs.py`) retire. Make `receiveState` and
   `runSerialized` (`host/state-application.ts`) Effects that their callers yield, so
   the Promise wrappers go (keeping that a newer reading can overtake one still being
   applied, and that a failed application is reported once).
4. **A last look.** For each boundary still standing, name what a user or a package relies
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

Decisions about one module are in that module's header.

**Not part of this work:** widgets' own Mounts, unless a user meets a fault; the transport
(`host/state-feed.ts`, `host/delivery.ts`), apart from yielding `receiveState`; the
algorithms that read the authored page; CodeMirror's editing; the frame pass and the test
harness.

**Waiting on an Effect release after 4.2.1:** Back and Forward stay in
`records/history.ts` until it ships `Effect-TS/effect#11909`. It also brings `#11584`,
`#11760` and `#11931`; `#11759` is still open.

**Left open by the maintainer:** which form of pre-JS HTML the published site ships
(`<noscript>` fallback, phased `HtmlServer` + `HtmlHydrate`, or keeping `#11192`'s
embedded state answer alone).

## How the work runs

- One overview session runs both this transition and the Effect server transition
  (`notes/effect-server-transition.md`), and each change gets a fresh builder. Before a
  builder starts, its brief names the Effect or Effect UI form it uses, and the owner
  that goes. Changes are built side by side unless one needs a contract another is still
  writing, and no two builders own one transition.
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
