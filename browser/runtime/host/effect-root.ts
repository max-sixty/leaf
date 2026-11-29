/* The mount every Effect UI view Leaf draws stands on: a widget's, which its element
   mounts (effect-widget.ts), and a surface of the runtime's own chrome, which mounts
   into a node the runtime made, as the Page Map mounts into its dialog
   (panel/page-map-dialog.ts).

   `mountRoot(component, props, container, options, scope)` mounts `component` into
   `container`, an empty node the caller owns, with `BrowserHost.mountEffect`, and
   returns its root, which stands until `scope` closes. The root draws its first view before `mountRoot`
   returns, and a later `setProps` or `send` in Effect UI's flush, a microtask later and
   before the browser's next frame. The component gets:

   - Leaf's `Html.Host`, so `HtmlCommand.focus` on an `Html.ref` puts the user on the
     node as `focusDestination(node, "move")` does, which never scrolls the page, lends a
     stop to a node that takes none and tells every reader of where the user is, and
     `HtmlCommand.scrollIntoView` brings the node into view as Leaf's `scrollIntoView`
     does, within this document. Effect UI's own host does the rest.
     `BrowserHost.mountEffect` merges its own `Html.Host` over the services the caller
     provides, so Leaf's is given with `Component.provide`, which wins over it.
   - The scheduler its Commands and Subscriptions run on: microtasks of the task that
     asked, so a Command a gesture issues runs before the browser's next frame (root
     AGENTS.md, "Responsiveness"). Without one, Effect UI posts them through its
     time-sliced HtmlScheduler, as later tasks.
   - The services `options.services` provides, as a widget's Leaf services
     (widget-services.ts).

   What reads the document a draw leaves follows it. An `HtmlCommand` that acts on an
   `Html.ref`, such as `focus` or `scrollIntoView`, runs once the draw the component's
   `update` caused has committed, so the component focuses or reveals a node it drew
   with one; its other Commands run as they are issued. A caller that starts a draw with `setProps` or
   `send` and then reads what it leaves, as a hold on where the user is does, waits
   with `afterDraw`. A root gives its owner no hook on a flush (`Renderer.Root` has
   only `model`, `send` and `setProps`), and a microtask queued after the call that
   queued the flush runs once that flush has committed, unless an update asked for a
   view transition (`$.viewTransition`), whose commit waits for the browser to start
   it. No view Leaf mounts asks for one. */
import {
  BrowserHost,
  Component,
  Effect,
  Html,
  Layer,
  Scheduler,
  Scope,
} from "/vendor/effect-ui.js";
import { focusDestination } from "../dom/focus.js";
import { scrollIntoView } from "../readings/landing-scroll.js";

/** A mounted component's root: its Model, and the calls that give it new props or a
 *  message. */
export type Root = {
  setProps: (props: unknown) => void;
  model: () => unknown;
  send: (message: unknown) => void;
};

const microtasks = new Scheduler.MixedScheduler("sync");

// A focus never scrolls, so `preventScroll` changes nothing, and a reveal moves the
// destination sideways only as far as it must, so `inline` changes nothing either.
const leafHost = Layer.succeed(Html.Host, {
  ...BrowserHost.htmlHost,
  focus: (element) => {
    focusDestination(element, "move");
  },
  scrollIntoView: (element, { behavior = "auto", block = "start" }) =>
    scrollIntoView(element, { behavior, block }),
});

// Each component given Leaf's host once, so every mount of it mounts one component.
const hosted = new WeakMap<object, unknown>();
const withLeafHost = (component: object) => {
  let given = hosted.get(component);
  if (!given)
    hosted.set(component, (given = Component.provide(component as any, leafHost)));
  return given;
};

/** Mount `component`, an Effect UI HTML component, into `container` with `props`, until
 *  `scope` closes. `key` tells repeated mounts of one component apart; `onEmit` hears
 *  the root's events and `fallback` draws in the root's place where it fails, as
 *  `BrowserHost.mountEffect` takes them. */
export function mountRoot(
  component: object,
  props: unknown,
  container: Node,
  {
    key,
    onEmit,
    fallback,
    services,
  }: {
    key: string;
    onEmit?: (event: any) => void;
    fallback?: (failure: any, h: any) => unknown;
    services?: Layer.Layer<any>;
  },
  scope: Scope.Closeable,
): Root {
  const mounting = BrowserHost.mountEffect(
    withLeafHost(component) as any,
    props,
    container as Element,
    { head: false, key, onEmit, fallback: fallback as any },
  ) as Effect.Effect<Root, never, any>;
  return Effect.runSync(
    (services ? mounting.pipe(Effect.provide(services)) : mounting).pipe(
      Effect.provideService(Scheduler.Scheduler, microtasks),
      Scope.provide(scope),
    ) as Effect.Effect<Root>,
  );
}

/** Run `then` once the draw a `setProps` or `send` just started has committed, where
 *  no view transition holds the commit back (above). */
export const afterDraw = (then: () => void) => Promise.resolve().then(then);
