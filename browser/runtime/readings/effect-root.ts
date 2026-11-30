/* The mount every Effect UI view Leaf draws stands on: a widget's, which its element
   mounts (effect-widget.ts), and a surface of the runtime's own chrome, which mounts
   into a node the runtime made, as the Page Map mounts into its dialog
   (panel/page-map-dialog.ts). A view of the chrome is `mountChrome`'s, which its
   owner draws with `draw`: the first draw runs `mountRoot` for a view that asks for no
   services, under a scope of its own, and reports a root that fails, and each later
   one gives the root its props. Every draw keeps the user's place in the view
   (`keepAcross`), and so does every draw a widget's element starts (effect-widget.ts),
   so a redraw that takes away the control the user is on hands them on, whichever
   view it is.

   `mountRoot(component, props, container, options)` is the Effect that mounts
   `component` into `container`, an empty node the caller owns, with
   `BrowserHost.mountEffect`, and gives back its root, a `Renderer.Root` typed by the
   component's Model, message and props. The caller runs it with the services the
   component's type still asks for, a widget's Leaf services (widget-services.ts) for
   one, and the Scope the root stands until it closes. The root draws its first view
   as the Effect runs, and a later `setProps` or `send` in Effect UI's flush, a
   microtask later and before the browser's next frame. The component gets:

   - Leaf's `Html.Host`, so `HtmlCommand.focus` on an `Html.ref` puts the user on the
     node as `focusDestination(node, "move")` does, which never scrolls the page, lends a
     stop to a node that takes none and tells every reader of where the user is, and
     `HtmlCommand.scrollIntoView` brings the node into view as Leaf's `scrollIntoView`
     does, within this document. Effect UI's own host does the rest.
     `BrowserHost.mountEffect` merges its own `Html.Host` over the services the caller
     provides, so Leaf's is given with `Component.provide`, which wins over it, and the
     Effect asks for no `Html.Host`.
   - The scheduler its Commands and Subscriptions run on: microtasks of the task that
     asked, so a Command a gesture issues runs before the browser's next frame (root
     AGENTS.md, "Responsiveness"). Without one, Effect UI posts them through its
     time-sliced HtmlScheduler, as later tasks.

   What reads the document a draw leaves follows it. The draw an `update` causes commits
   in the flush that update queues. An `HtmlCommand` that acts on an `Html.ref`, such as
   `focus` or `scrollIntoView`, runs once that draw has committed, so the component
   focuses or reveals a node it drew with one. Its other Commands start on a later
   microtask, often once that draw has committed and started its Mounts, so a Command
   and those Mounts never count on each other having run. A draw starts its
   `beforeCommit` Mounts before it commits, whether or not the Layers its component
   provides stand, and its other Mounts as it commits, once those Layers stand, so no
   Mount counts on another having started. A message a Mount sends as it starts can
   start another draw, which may commit before or after a microtask the first draw's
   work queued, so work that must follow the latest draw takes what it needs from the
   args its `changes` last gave, as `Outputs` does (effect-widget.ts), rather than from
   the document one microtask later. An owner that draws a chrome view and then reads
   what the draw leaves, as a measure of what it drew, waits on the promise its `draw`
   gives, as the hold on where the user is does. A root gives its owner no hook on a
   flush (`Renderer.Root`'s `send` and `setProps` return nothing), and a microtask
   queued after the call that queued the flush runs once that flush has committed,
   unless an update asked for a view transition (`$.viewTransition`), whose commit
   waits for the browser to start it. No view Leaf mounts asks for one. */
import {
  BrowserHost,
  Cause,
  Component,
  Effect,
  Exit,
  Html,
  Layer,
  Scheduler,
  Scope,
} from "/vendor/effect-ui.js";
import type { Renderer } from "@effect/ui";
import { focusDestination, holdFocus } from "../dom/focus.js";
import { scrollIntoView } from "./landing-scroll.js";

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

/** The Effect that mounts `component`, an Effect UI HTML component, into `container`
 *  with `props`. `key` tells repeated mounts of one component apart; `onEmit` hears the
 *  root's events and `fallback` draws in the root's place where it fails, as
 *  `BrowserHost.mountEffect` takes them. */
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
  props: Props,
  container: Element,
  options: { key: string } & Pick<
    BrowserHost.MountOptions<Html.Elements, never, Events>,
    "onEmit" | "fallback"
  >,
) =>
  BrowserHost.mountEffect<string, Props, Model, Msg, Events, R, Html.Elements>(
    Component.provide(component, leafHost),
    props,
    container,
    {
      head: false,
      ...options,
    },
  ).pipe(Effect.provideService(Scheduler.Scheduler, microtasks));

// Runs `then` once the draw a `setProps` or `send` just started has committed, where
// no view transition holds the commit back (above).
const afterDraw = <T>(then: () => T) => Promise.resolve().then(then);

type Keep = NonNullable<Parameters<typeof holdFocus>[1]>;
type StandIns = Parameters<NonNullable<ReturnType<typeof holdFocus>>>;

/** Keeps where the user is in `scope` across each draw of a view drawn there. `drawn`,
 *  called in the task that started a draw, holds the node the user is on
 *  (dom/focus.js, `holdFocus`, with `keep`'s options) and, once the draw has
 *  committed, puts them back as that hold's restore says: where the draw took their
 *  node away, on the node `keep`'s key marks now, else on `standIns`, else nowhere. A
 *  draw started before the last one's draw committed carries that one's hold where it
 *  finds the user already gone, and only the latest restores, then runs `drawn` (the
 *  owner's work after its draws), in the same task, so no newer draw comes between.
 *  `drawn`'s promise resolves after that, with whether its draw was the latest.
 *  `cancel` drops a hold whose draw won't come, as a view closed before its flush. */
export function keepAcross(scope: Element, keep: Keep = {}, latest?: () => void) {
  let pending: { restore: ReturnType<typeof holdFocus> } | undefined;
  return {
    drawn(...standIns: StandIns): Promise<boolean> {
      const pass = { restore: holdFocus(scope, keep) ?? pending?.restore ?? null };
      pending = pass;
      return afterDraw(() => {
        if (pending !== pass) return false;
        pending = undefined;
        pass.restore?.(...standIns);
        latest?.();
        return true;
      });
    },
    cancel() {
      pending = undefined;
    },
  };
}

let chromeMounts = 0;

/** A view of the runtime's own chrome that asks for no services, drawn into
 *  `container`, an empty node the caller owns. `draw(props, ...standIns)` mounts
 *  `component` on its first call, which draws at once, so its nodes stand as `draw`
 *  returns, and gives the root `props` on each later one, which draws in Effect UI's
 *  flush; across a later draw the user keeps their place in `container` (`keepAcross`,
 *  with `keep`), and its promise says, once it has committed, whether it was the
 *  latest. `send` gives the
 *  root a message, its draw kept the same way. `close` frees `container` at once.
 *  `onEmit` hears the root's events. A root that fails stands as an empty box, and its
 *  failure is reported as an uncaught error is, so the page goes on without the view;
 *  `onFailure` hears that it failed, in the draw that failed, for an owner that puts the
 *  view away or mounts it again. The root stays inside, so no owner draws around the
 *  hold. */
export function mountChrome<Props, Model, Msg, Events>(
  component: Component.Component<
    string,
    Props,
    Model,
    Msg,
    Events,
    never,
    Html.Elements,
    unknown
  >,
  container: Element,
  {
    onFailure,
    keep,
    ...options
  }: Pick<BrowserHost.MountOptions<Html.Elements, never, Events>, "onEmit"> & {
    onFailure?: () => void;
    keep?: Keep;
  } = {},
) {
  const scope = Scope.makeUnsafe();
  const keeper = keepAcross(container, keep);
  let root: Renderer.Root<Model, Msg, Props> | null = null;
  return {
    draw(props: Props, ...standIns: StandIns): Promise<boolean> {
      if (root) {
        root.setProps(props);
        return keeper.drawn(...standIns);
      }
      root = Effect.runSync(
        mountRoot(component, props, container, {
          ...options,
          key: `chrome-${++chromeMounts}`,
          fallback: (failure, h) => {
            onFailure?.();
            queueMicrotask(() => reportError(Cause.squash(failure.cause)));
            return h.span;
          },
        }).pipe(Scope.provide(scope)),
      );
      return Promise.resolve(true);
    },
    send(message: Msg, ...standIns: StandIns): Promise<boolean> {
      root?.send(message);
      return keeper.drawn(...standIns);
    },
    // Closing takes the view's nodes away at once and lets each of its Mounts finish
    // letting go after, as one holding a library's element may take a while to. A draw
    // it overtakes never commits, so its hold goes too.
    close: () => {
      keeper.cancel();
      void Effect.runFork(Scope.close(scope, Exit.void));
    },
  };
}
