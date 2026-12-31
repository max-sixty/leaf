/* The mount every Effect UI view Leaf draws stands on: the document's root
   (`document-root.ts`), which draws the body and chrome. The user stays on every node a
   draw keeps, as Effect UI keeps them.

   `mountRoot(component, props, container, options)` is the Effect that mounts
   `component` into `container` (an empty chrome container, or `<body>` for the
   document root, which alone writes the document's head: `head: true`) with
   `BrowserHost.mountEffect` over `container.ownerDocument`, and gives back its root, a
   `Renderer.Root` typed by the component's Model, message and props. The caller runs it
   with the services the component's type still asks for and the Scope the root stands
   until it closes, so a view under it that needs a service its caller's context lacks
   fails to type-check there: the document's context (base/document-context.js), which
   holds the document's shared `AtomRegistry`, so `UiAtom` readers and writers across
   roots and widgets share one reactive graph per document, the services the root's
   Layers build and any optional `DevTools.layer()` context composed into them
   (`browser/leaf.ts`). The root draws its first view as the Effect runs, and a later
   `setProps` or `send` in Effect UI's flush, a microtask later and before the browser's
   next frame. Each root provides:

   - Leaf's `Html.Host` (`Component.provide(component, leafHost)`), so `HtmlCommand.focus`
     on an `Html.ref` puts the user on the node as `focusDestination(node, "move")` does,
     which never scrolls the page, lends a stop to a node that takes none and tells every
     reader of where the user is, and `HtmlCommand.scrollIntoView` brings the node into
     view as Leaf's `scrollIntoView` does, within this document. Effect UI's own host does
     the rest.
   - The scheduler its Subscriptions run on, and any Command Effect UI defers rather
     than starting in the task that issued it, as it defers starts past the first
     hundred in one task: microtasks of the task that asked, so they too run before the
     browser's next frame (root AGENTS.md, "Responsiveness"). Without one, Effect UI
     posts them through its time-sliced HtmlScheduler, as later tasks.

   What reads the document a draw leaves follows it. The draw an `update` causes commits
   in the flush that update queues. An `HtmlCommand` that acts on an `Html.ref`, such as
   `focus` or `scrollIntoView`, runs once that draw has committed, so the component
   focuses or reveals a node it drew with one. Its other Commands start as soon as
   that update is applied, before the draw commits and starts its Mounts, where the
   update answers a message or an owner's `setProps`; an update a child's
   `onPropsChange` asks for applies inside its parent's flush, and its Commands start
   once that flush has committed. A Command and those Mounts never count on each other
   having run. A draw starts its
   `beforeCommit` Mounts before it commits, whether or not the Layers its component
   provides stand, and its other Mounts as it commits, once those Layers stand, so no
   Mount counts on another having started. A message a Mount sends as it starts can
   start another draw, which may commit before or after a microtask the first draw's
   work queued, so work that must follow the latest draw takes what it needs from the
   args its `changes` last gave rather than from the document one microtask later. A
   root gives its owner no hook on
   a flush (`Renderer.Root`'s `send` and `setProps` return nothing), and a microtask
   queued after the call that queued the flush runs once that flush has committed,
   unless an update asked for a view transition (`$.viewTransition`), whose commit
   waits for the browser to start it. No view Leaf mounts asks for one. By then each
   Mount that writes as its args arrive has written what the draw gave it, since the
   flush hands a Mount its args and starts a new one synchronously, as a thread's
   message words are written (records/thread/transcript.ts, `Words`). A Mount that
   writes a microtask later may not have. */
import {
  AtomRegistry,
  BrowserHost,
  Component,
  Effect,
  Html,
  HtmlHydrate,
  Layer,
  type Renderer,
  Scheduler,
} from "/vendor/effect-ui.js";
import { syncScheduler } from "../base/effect-runtime.js";
import { focusDestination } from "../dom/focus.js";
import { move } from "../dom/dom-move.js";
import { scrollIntoView } from "./landing-scroll.js";

// A focus never scrolls, so `preventScroll` changes nothing, and a reveal moves the
// destination sideways only as far as it must, so `inline` changes nothing either.
const leafHost = Layer.succeed(Html.Host, {
  ...BrowserHost.htmlHost,
  focus: (element) => {
    focusDestination(element, "move");
  },
  scrollIntoView: (element, { block = "start" }) => scrollIntoView(element, { block }),
});

/** Keep the Effect UI DevTools overlay iframe outside `<body>`, the document root's
 *  container, by moving it directly under `<html>` when `devToolsLayer` builds: a pause
 *  hides the container (`display: none`) and would hide the overlay that resumes it. */
export const withDevToolsFrame = <A>(
  doc: Document,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry>,
): Layer.Layer<A, never, AtomRegistry.AtomRegistry> =>
  Layer.effectDiscard(
    Effect.sync(() => {
      const frame = doc.body?.querySelector<HTMLElement>(
        ":scope > iframe[data-effect-ui-devtools]",
      );
      if (frame) move(doc.documentElement, frame, null);
    }),
  ).pipe(Layer.provideMerge(layer));

/** The Effect that mounts `component`, an Effect UI HTML component, into `container`
 *  with `props`. `key` tells repeated mounts of one component apart; `onEmit` hears the
 *  root's events, `fallback` draws in the root's place where it fails and `head` says
 *  whether the root writes the document's head, as `BrowserHost.mountEffect` takes
 *  them. */
export const mountRoot = <Props, Model, Msg, Events, R>(
  component: Component.Component<
    string,
    Props,
    Model,
    Msg,
    Events,
    R,
    Html.Elements,
    unknown
  >,
  props: Component.PropsInput<Props>,
  container: Element,
  options: {
    key?: string | undefined;
    hydrateState?: Renderer.State | undefined;
  } & Pick<
    BrowserHost.MountOptions<Html.Elements, never, Events>,
    "onEmit" | "fallback" | "head"
  > = {},
) => {
  const { hydrateState, key, ...rest } = options;
  const wrapped = Component.provide(component, leafHost);
  const mounted = hydrateState
    ? HtmlHydrate.hydrateEffect(wrapped, props, container, hydrateState, {
        head: false,
        ...rest,
      })
    : BrowserHost.mountEffect<string, Props, Model, Msg, Events, R, Html.Elements>(
        wrapped,
        props,
        container,
        { head: false, ...(key === undefined ? {} : { key }), ...rest },
      );
  return mounted.pipe(Effect.provideService(Scheduler.Scheduler, syncScheduler));
};
