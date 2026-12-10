/* The mount every Effect UI view Leaf draws stands on: the document's root
   (`document-root.ts`), which draws the body and chrome, isolated test trees
   (`readings/authored-tree.ts`), and a chrome root `mountChrome` mounts into a node the
   runtime made, as the Page Map mounts into its dialog (panel/page-map-dialog.ts). A
   view of the chrome is `mountChrome`'s, driven by a props
   atom (`Atom.Atom<Props>`): it runs `mountRoot` for a view whose runtime requirements
   live in the shared document context (`AtomRegistry` plus any entry-supplied document
   layers such as `Seat`), under a scope of its own, and reports a root that
   fails, or an owner's handling of its events that throws.
   Every chrome draw holds the user's place in the view (`keepAcross`), so the user stays
   on a control a redraw keeps and one that takes their control away hands them to what
   its owner names: the node its key now marks, or a stand-in. Page and message widgets
   preserve focus per flush through `Seat`'s tree-level `Renderer.onFlush` hook
   (`host/widget-seat.ts`).

   `mountRoot(component, props, container, options)` is the Effect that mounts
   `component` into `container`, an empty node the caller owns, with
   `BrowserHost.mountEffect` over `container.ownerDocument`, and gives back its root, a
   `Renderer.Root` typed by the component's Model, message and props. The caller runs it
   with the services the component's type still asks for and the Scope the root stands
   until it closes. The root draws its first view as the Effect runs, and a later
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
   - The document's shared `AtomRegistry` (`documentRuntimeFor(doc).layer`), so
     `UiAtom` readers and writers across chrome roots and widgets share one reactive
     graph per document.
   - Any optional `DevTools.layer()` context attached to the document for a developer
     preview (`attachDevTools`), supplying `MessageLog` and `BrowserHost.Controllables`.

   What reads the document a draw leaves follows it. The draw an `update` causes commits
   in the flush that update queues. An `HtmlCommand` that acts on an `Html.ref`, such as
   `focus` or `scrollIntoView`, runs once that draw has committed, so the component
   focuses or reveals a node it drew with one. Its other Commands start as soon as
   that update is applied, before the draw commits and starts its Mounts, and a Command
   and those Mounts never count on each other having run. A draw starts its
   `beforeCommit` Mounts before it commits, whether or not the Layers its component
   provides stand, and its other Mounts as it commits, once those Layers stand, so no
   Mount counts on another having started. A message a Mount sends as it starts can
   start another draw, which may commit before or after a microtask the first draw's
   work queued, so work that must follow the latest draw takes what it needs from the
   args its `changes` last gave rather than from the document one microtask later. An
   owner that updates a chrome view's props atom and then reads what the draw leaves, as
   a measure of what it drew, waits on `committed`, the promise of its latest draw, as
   the hold on where the user is does. A root gives its owner no hook on
   a flush (`Renderer.Root`'s `send` and `setProps` return nothing), and a microtask
   queued after the call that queued the flush runs once that flush has committed,
   unless an update asked for a view transition (`$.viewTransition`), whose commit
   waits for the browser to start it. No view Leaf mounts asks for one. By then each
   Mount that writes as its args arrive has written what the draw gave it, since the
   flush hands a Mount its args and starts a new one synchronously, as a thread's
   message words are written (records/thread/transcript.ts, `Words`). A Mount that
   writes a microtask later, as `Contribute` does (effect-widget.ts), may not have. */
import {
  Atom,
  AtomRegistry,
  BrowserHost,
  Cause,
  Component,
  type Context,
  Effect,
  Exit,
  Html,
  Layer,
  Mount,
  Scheduler,
  Schema,
  Scope,
  Stream,
} from "/vendor/effect-ui.js";
import { documentRuntimeFor } from "../base/effect-runtime.js";
import { focusDestination, focused } from "../dom/focus.js";
import { readAtom } from "../base/state-atom.js";
import { deepFocus } from "../dom/focus-targets.js";
import { holdFocus } from "../dom/focus-holds.js";
import { leadChildren } from "../dom/dom-children.js";
import { move } from "../dom/dom-move.js";
import { isNode } from "../lib/shadow-tree.js";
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
const syncScheduler = Layer.succeed(Scheduler.Scheduler, microtasks);

const documentLayer = (doc: Document) =>
  Layer.mergeAll(syncScheduler, documentRuntimeFor(doc).layer);

type DocumentContext = Context.Context<AtomRegistry.AtomRegistry | Scheduler.Scheduler>;

// One shared sync microtask Scheduler + AtomRegistry (plus entry-supplied `Seat` and
// optional preview DevTools) context per document.
const documentContexts = new WeakMap<Document, DocumentContext>();

const composeDocumentContext = <A>(
  doc: Document,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry>,
): Effect.Effect<DocumentContext> => {
  const existing = documentContexts.get(doc);
  const base = existing ? Layer.succeedContext(existing) : documentLayer(doc);
  return Layer.buildWithScope(
    layer.pipe(Layer.provideMerge(base)),
    Scope.makeUnsafe(),
  ) as Effect.Effect<DocumentContext>;
};

export function documentContextFor(doc: Document): DocumentContext {
  let context = documentContexts.get(doc);
  if (!context) {
    context = Effect.runSync(
      Layer.buildWithScope(documentLayer(doc), Scope.makeUnsafe()),
    ) as DocumentContext;
    documentContexts.set(doc, context);
  }
  return context;
}

/** Merge a document-level Layer into `doc`'s shared context synchronously before its
 *  first root mounts so page and chrome roots share it without setter globals. */
export function provideDocumentLayer<A>(
  doc: Document,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry>,
): () => void {
  const previous = documentContexts.get(doc);
  documentContexts.set(doc, Effect.runSync(composeDocumentContext(doc, layer)));
  return () => {
    if (previous) documentContexts.set(doc, previous);
    else documentContexts.delete(doc);
  };
}

/** Build a document-level Layer carrying an optional Effect UI DevTools layer
 *  (`DevTools.layer()`) into `doc`'s shared context and move its overlay iframe off
 *  `document.body` so every root mounted via `mountRoot` on `doc` receives it. */
export async function attachDevTools<A>(
  doc: Document,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry>,
): Promise<void> {
  const context = await Effect.runPromise(composeDocumentContext(doc, layer));
  // `DevTools.layer()` appends its overlay iframe to `document.body`, which Leaf mounts
  // `LeafDocument` directly into `<body>`, clearing or hiding the body during pause.
  // Move the iframe beside `chromeRoot` on `<html>` via `move` (`moveBefore`) so its
  // mounted overlay survives without reloading and stays visible during Time travel.
  const frame = doc.body?.querySelector<HTMLElement>(
    ":scope > iframe[data-effect-ui-devtools]",
  );
  if (frame) move(doc.documentElement, frame, null);
  documentContexts.set(doc, context);
}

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
  props: Component.PropsInput<Props>,
  container: Element,
  options: { key: string } & Pick<
    BrowserHost.MountOptions<Html.Elements, never, Events>,
    "onEmit" | "fallback"
  >,
) =>
  Effect.suspend(() =>
    BrowserHost.mountEffect<string, Props, Model, Msg, Events, R, Html.Elements>(
      Component.provide(component, leafHost),
      props,
      container,
      {
        head: false,
        ...options,
      },
    ).pipe(Effect.provide(documentContextFor(container.ownerDocument))),
  );

/** Synchronously mount a root component whose requirements live in the shared document
 *  context under a dedicated scope, forwarding failures to `failed` and returning a
 *  teardown callback. */
export function mountScopedRoot<Props, Model, Msg, Events>(
  component: Component.Component<
    string,
    Props,
    Model,
    Msg,
    Events,
    AtomRegistry.AtomRegistry | Scheduler.Scheduler,
    Html.Elements,
    unknown
  >,
  props: Component.PropsInput<Props>,
  container: Element,
  {
    key,
    failed = () => {},
  }: { key: string; failed?: ((cause: unknown) => void) | undefined },
): () => void {
  const scope = Scope.makeUnsafe();
  Effect.runSync(
    mountRoot(component, props, container, {
      key,
      fallback: (failure, h) => {
        queueMicrotask(() => failed(failure.cause));
        return h.span;
      },
    }).pipe(Scope.provide(scope)),
  );
  return () => void Effect.runFork(Scope.close(scope, Exit.void));
}

/** Works around Effect: a root's owner hears no commit of its draws.
 *  Runs `then` once the draw a `setProps` or `send` just started has committed, where
 *  no view transition holds the commit back (above): Effect UI flushes a draw on a
 *  microtask, as `BrowserHost.mount` documents. Effect UI's guides do such work inside
 *  the component that draws, with an `HtmlCommand`, a Mount or `Renderer.onFlush`, so
 *  this goes once each caller's work has moved there. */
export const afterDraw = <T>(then: () => T | PromiseLike<T>): Promise<T> =>
  Promise.resolve().then(then);

type Keep = NonNullable<Parameters<typeof holdFocus>[1]> & {
  standIns?: Parameters<NonNullable<ReturnType<typeof holdFocus>>>;
};

/** Keeps where the user is in `scope` across each draw of a view drawn there. `drawn`,
 *  called in the task that started a draw, holds the node the user is on
 *  (dom/focus-holds.js, `holdFocus`, with `keep`'s options) and, once the draw has
 *  committed, puts them back as that hold's restore says: where the draw took their
 *  node away, on the node `keep`'s key marks now, else on `keep`'s `standIns`, else
 *  nowhere. A draw started before the last one's draw committed carries that one's hold
 *  where it finds the user already gone, and only the latest restores, then runs
 *  `latest` (the owner's work after its draws), in the same task, so no newer draw
 *  comes between. An earlier superseded draw's promise chains onto that latest draw,
 *  and if `latest` starts a follow-up draw, the promise waits for it too. `committed`
 *  gives the latest draw's promise while it is pending, and a resolved one where none
 *  is. `cancel` drops a hold whose draw won't come, as a view closed before its flush. */
function keepAcross(
  scope: Element,
  { standIns = [], ...keep }: Keep = {},
  latest?: () => void,
) {
  let pending:
    | { restore: ReturnType<typeof holdFocus>; drawn: Promise<void> }
    | undefined;
  const latestDrawn = () => pending?.drawn;
  return {
    drawn(): Promise<void> {
      const restore = holdFocus(scope, keep) ?? pending?.restore ?? null;
      // A user on `scope` itself, as on a text field whose placeholder a view draws
      // inside it, who is still on the node they were on once it has drawn, is where
      // the hold would leave them, and its restore would lay the page out again to ask
      // whether `scope` is still drawn. Where the draw hides `scope` through a
      // stylesheet, as a widget's may once it has nothing to list, the browser lets go of
      // their focus a frame later.
      const stays = restore && focused(readAtom) === scope ? deepFocus() : null;
      const drawn: Promise<void> = afterDraw(() => {
        if (pending?.drawn !== drawn) return latestDrawn();
        pending = undefined;
        if (!stays || deepFocus() !== stays) restore?.(...standIns);
        const rerun = latestDrawn();
        if (rerun) return rerun;
        latest?.();
        return latestDrawn();
      });
      pending = { restore, drawn };
      return drawn;
    },
    committed: (): Promise<void> => pending?.drawn ?? Promise.resolve(),
    cancel() {
      pending = undefined;
    },
  };
}

let chromeMounts = 0;

/** A view of the runtime's own chrome (`mountChrome`), given messages of `Msg`. */
export type ChromeView<Msg = never> = {
  send(message: Msg): Promise<void>;
  committed(): Promise<void>;
  close(): void;
};

type ChromeComponent<Props, Model, Msg, Events> = Component.Component<
  string,
  Props,
  Model,
  Msg,
  Events,
  AtomRegistry.AtomRegistry,
  Html.Elements,
  unknown
>;

type ChromeMountOptions<Events> = Pick<
  BrowserHost.MountOptions<Html.Elements, never, Events>,
  "onEmit"
> & {
  onFailure?: () => void;
  keep?: Keep;
  latest?: () => void;
};

/** Mounts a chrome view whose runtime requirements live in the shared document context
 *  (`AtomRegistry` plus entry layers) into `container`, an empty node the caller owns,
 *  driven by `props` (`Atom.Atom<Props>`): it mounts synchronously from the atom's current
 *  value, keeps focus across every update (`keepAcross`, with `keep`), runs `latest` once
 *  the latest draw commits, and exposes `send`, `committed`, and `close`. */
export function mountChrome<Props, Model, Msg, Events>(
  component: ChromeComponent<Props, Model, Msg, Events>,
  container: Element,
  props: Atom.Atom<Props>,
  { onFailure, keep, latest, onEmit }: ChromeMountOptions<Events> = {},
): ChromeView<Msg> {
  const scope = Scope.makeUnsafe();
  const keeper = keepAcross(container, keep, latest);
  const { registry } = documentRuntimeFor(container.ownerDocument);
  const initial = registry.get(props);
  const root = Effect.runSync(
    mountRoot(component, Effect.succeed(initial), container, {
      onEmit:
        onEmit &&
        ((event) => {
          try {
            onEmit(event);
          } catch (error) {
            reportError(error);
          }
        }),
      key: `chrome-${++chromeMounts}`,
      fallback: (failure, h) => {
        onFailure?.();
        queueMicrotask(() => reportError(Cause.squash(failure.cause)));
        return h.span;
      },
    }).pipe(Scope.provide(scope)),
  );
  const syncProps = (next: Props) => {
    root.setProps(next);
    void keeper.drawn();
  };
  const stop = registry.subscribe(props, syncProps);
  const current = registry.get(props);
  if (!Object.is(current, initial)) syncProps(current);
  return {
    send(message: Msg): Promise<void> {
      root.send(message);
      return keeper.drawn();
    },
    committed: () => afterDraw(keeper.committed),
    // Closing takes the view's nodes away at once and lets each of its Mounts finish
    // letting go after, as one holding a library's element may take a while to. A draw
    // it overtakes never commits, so its hold goes too.
    close: () => {
      stop();
      keeper.cancel();
      void Effect.runFork(Scope.close(scope, Exit.void));
    },
  };
}

const Nodes = Schema.Array(Schema.declare(isNode));
const takeOut = (element: Element, nodes: readonly Node[]) => {
  for (const node of nodes) if (node.parentNode === element) element.removeChild(node);
};

const adoptNodes = (
  element: Element,
  changes: Stream.Stream<{ readonly nodes: readonly Node[] }>,
  failed: (error: unknown) => void,
) => {
  // Each node an arg names, and what it put in the element: itself, or a fragment's
  // children, which leave the fragment as they are placed.
  let held = new Map<Node, readonly Node[]>();
  const placedBy = (node: Node) =>
    held.get(node) ??
    (node.nodeType === node.DOCUMENT_FRAGMENT_NODE ? [...node.childNodes] : [node]);
  return Stream.runForEach(changes, ({ nodes }) =>
    Effect.sync(() => {
      const next = new Map(nodes.map((node) => [node, placedBy(node)] as const));
      takeOut(
        element,
        [...held].flatMap(([node, placedNodes]) => (next.has(node) ? [] : placedNodes)),
      );
      held = next;
      const ordered = [...next.values()].flat();
      try {
        leadChildren(element, ordered);
      } catch (error) {
        failed(error);
      }
    }),
  ).pipe(
    Effect.ensuring(Effect.sync(() => takeOut(element, [...held.values()].flat()))),
    Effect.as(Component.noop),
  );
};

/** Places `nodes`, which the caller made and keeps, as the leading children of the
 *  element a view draws it on, ahead of whatever the view draws there:
 *  `h.div.onMount(Adopt({ nodes: [editor] }))`. A node keeps its place, and whatever
 *  it holds, such as an editor's words, caret and history, as long as the view issues
 *  it, and a fragment places its children. It follows the nodes as each draw changes
 *  them, and takes a node out of the element once no draw names it or the view stops
 *  issuing it. It places them before the draw commits, so focus the draw places finds
 *  them standing. A node that can't stand there is reported, and the view draws on. */
export const Adopt = Mount.make(
  "Adopt",
  { args: { nodes: Nodes }, beforeCommit: true },
  (element: Element, _args, changes) =>
    adoptNodes(element, changes, (error) => queueMicrotask(() => reportError(error))),
);
