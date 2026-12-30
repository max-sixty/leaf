# Effect UI transition

The move of Leaf's browser runtime onto Effect UI, which the maintainer counts as
finished. This file holds the goal, where the code stands, the maintainer's decisions and
how a change is judged.
`browser/AGENTS.md`, "Renderers", says how the code is written.

## Goal

Leaf's browser code reads as if it had been designed around Effect UI from the start:

- One Effect UI tree draws the page and everything Leaf adds to it. A plain
  `Layer.effect` service drives what isn't HTML, such as scroll, focus and storage.
- Every fact has one owner and one writer, inside Effect or Effect UI.
- Each change takes out an old owner, so the runtime ends with less logic than it
  started with. Lines of code are a rough measure of that, not the aim.

`dev/leaf-dev effect-census` counts the old forms still in the code, and its `--check`
refuses a change that raises their total. It isn't a list to work through, since most
sites it counts are one read as the user acts.

## Where it stands

One root draws the page and all of Leaf's chrome. The document pass, the stage scheduler
and the separate chrome roots are gone. The floating panel, the comment box, thread
opening and navigation, the margin's cards, comment marks and layout, Versions and
comparing them, page search and the page modes have each been rebuilt whole. Every owner
offers its keys from a view.

`CommentBox` (`annotations/composing/box.ts`) is the comment box's one owner. Its state is
atoms, every gesture that opens or closes the box goes through the service, and a widget's
seat is judged before the box moves there.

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
- Packages keep the interface for a thread reader of their own, which draws in the page's
  tree, never in its own shadow root.
- A reload brings everything back exactly, a discarded tab's included (`prepaint.ts`).
- What runs before the app loads (`prepaint.ts`, `bootstrap.ts`) stays outside it, so a
  page whose script fails can still be read and keeps the user's words.
- Send keeps today's motion (`comment-placement.ts`).
- The published site ships a `<noscript>` fallback in `live-shell.ts`, deferring
  `HtmlServer` and `HtmlHydrate`.

Decisions about one module are in that module's header.

**Not part of this work:** widgets' own Mounts, unless a user meets a fault; the transport
(`host/state-feed.ts`, `host/delivery.ts`); the algorithms that read the authored page;
the search for a pin's spot (`pin-placement.ts`); CodeMirror's editing; the frame pass and
the test harness; Copy as a button component, the live sample as a scoped fiber and
tooltips' order, which are small; and Back and Forward on Effect UI's Router
(`records/history.ts`): Effect 4.2.2 adds `scroll: false`, `onHash`, and `onLeave`
(`effect#11899`), but `Router.make` still owns `history.state`, writes synchronously on
init, pop, and replace, and lacks a Navigation API intercept hook, while
`BrowserRouter` uses `popstate` and saves only `{x, y}` scroll pixels.

## Judging a change

- Judge a change by the owner, writer or round trip it takes out.
- Ask the maintainer before a change that would reopen a decision above, patch or work
  around Effect, edit the census, or leave two owners for one job. When a change that
  retires old forms would still raise the census's total, show the maintainer the counts
  rather than rewriting the new sites into a form the census doesn't count.
