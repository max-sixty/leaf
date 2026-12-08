/* The mount every Effect UI view Leaf draws stands on: a widget's, which its element
   mounts (effect-widget.ts), and a surface of the runtime's own chrome, which mounts
   into a node the runtime made, as the Page Map mounts into its dialog
   (panel/page-map-dialog.ts). A view of the chrome is `mountChrome`'s, either fed by a
   props atom (`props`, via `UiAtom.share`) or drawn imperatively with `draw`: it runs
   `mountRoot` for a view that asks only for the document's shared `AtomRegistry`, under
   a scope of its own, and reports a root that fails, or an owner's
   handling of its events that throws.
   Every draw holds the user's place in the view (`keepAcross`), and so does every draw
   a widget's element starts (effect-widget.ts), so the user stays on a control a
   redraw keeps, whichever view it is, and one that takes their control away hands them
   to what its owner names: the node its key now marks, or a stand-in.

   `mountRoot(component, props, container, options)` is the Effect that mounts
   `component` into `container`, an empty node the caller owns, with `Renderer.mount`
   over one shared `BrowserHost.layer({ document })` per document (keyed by
   `container.ownerDocument` so isolated documents such as iframes and test windows keep
   their own host and document services), and gives back its root, a `Renderer.Root`
   typed by the component's Model, message and props. The caller runs it with the
   services the component's type still asks for, a widget's Leaf services
   (effect-widget.ts, "Services") for one, and the Scope the root stands until it closes. The root
   draws its first view as the Effect runs, and a later `setProps` or `send` in Effect
   UI's flush, a microtask later and before the browser's next frame. The shared
   per-document context provides:

   - Leaf's `Html.Host`, so `HtmlCommand.focus` on an `Html.ref` puts the user on the
     node as `focusDestination(node, "move")` does, which never scrolls the page, lends a
     stop to a node that takes none and tells every reader of where the user is, and
     `HtmlCommand.scrollIntoView` brings the node into view as Leaf's `scrollIntoView`
     does, within this document. Effect UI's own host does the rest. Leaf's `Html.Host`
     is merged after `BrowserHost.layer({ document })`, so it wins over Effect UI's.
   - The scheduler its Subscriptions run on, and any Command Effect UI defers rather
     than starting in the task that issued it, as it defers starts past the first
     hundred in one task: microtasks of the task that asked, so they too run before the
     browser's next frame (root AGENTS.md, "Responsiveness"). Without one, Effect UI
     posts them through its time-sliced HtmlScheduler, as later tasks.
   - The document's shared `AtomRegistry` (`documentRuntimeFor(doc).layer`), so
     `UiAtom` readers and writers across chrome roots and widgets share one reactive
     graph per document.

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
   args its `changes` last gave rather than from the document one microtask later. An owner that draws a chrome view and then reads
   what the draw leaves, as a measure of what it drew, waits on the promise its `draw`
   gives, or on `committed`, the promise of its latest draw, where other code started
   that draw, as the hold on where the user is does. A root gives its owner no hook on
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
  Effect,
  Equal,
  Exit,
  Html,
  Layer,
  MessageLog,
  Mount,
  Renderer,
  Scheduler,
  Schema,
  Scope,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntimeFor } from "../base/effect-runtime.js";
import { focusDestination, focused } from "../dom/focus.js";
import { readAtom } from "../base/state-atom.js";
import { deepFocus } from "../dom/focus-targets.js";
import { holdFocus } from "../dom/focus-holds.js";
import { leadChildren } from "../dom/dom-children.js";
import { SameNode } from "../lib/effect-helpers.js";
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

const buildDocumentContext = (doc: Document) =>
  Effect.runSync(
    Layer.buildWithScope(
      Layer.mergeAll(
        BrowserHost.layer({ document: doc }),
        leafHost,
        syncScheduler,
        documentRuntimeFor(doc).layer,
      ),
      Scope.makeUnsafe(),
    ),
  );

type DocumentContext = ReturnType<typeof buildDocumentContext>;

// One shared BrowserHost + Leaf Html.Host + sync microtask Scheduler + AtomRegistry
// context per document. `BrowserHost.layer` attaches document listeners per active
// subscription, so holding the context for the document's lifetime leaves no idle
// listeners.
const documentContexts = new WeakMap<Document, DocumentContext>();

function documentContextFor(doc: Document): DocumentContext {
  let context = documentContexts.get(doc);
  if (!context) {
    context = buildDocumentContext(doc);
    documentContexts.set(doc, context);
  }
  return context;
}

const DEVTOOLS_KEY = Symbol.for("effect/ui/devtools");

// Reads the `MessageLog` installed on `doc.defaultView` by `@effect/ui-devtools`'s
// `DevTools.attach()`, when a developer preview injects it. Shipped pages carry no
// DevTools code, so this stays `undefined` outside opt-in developer previews.
function attachedDevToolsLog(doc: Document): MessageLog | undefined {
  const view = doc.defaultView;
  if (!view) return undefined;
  const hook: unknown = Reflect.get(view, DEVTOOLS_KEY);
  if (typeof hook !== "object" || hook === null) return undefined;
  const log: unknown = Reflect.get(hook, "messageLog");
  if (typeof log !== "object" || log === null || Reflect.get(log, "enabled") !== true)
    return undefined;
  const record: unknown = Reflect.get(log, "record");
  if (typeof record !== "function") return undefined;
  return {
    enabled: true,
    record: (entry) => {
      Reflect.apply(record, log, [entry]);
    },
  };
}

/** The Effect that mounts `component`, an Effect UI HTML component, into `container`
 *  with `props`. `key` tells repeated mounts of one component apart; `onEmit` hears the
 *  root's events and `fallback` draws in the root's place where it fails, as
 *  `Renderer.mount` takes them. When a developer preview attaches `@effect/ui-devtools`
 *  to `container.ownerDocument.defaultView`, the root records its entries in the
 *  DevTools log. */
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
  Effect.suspend(() => {
    const devLog = attachedDevToolsLog(container.ownerDocument);
    const mounted = Renderer.mount<string, Props, Model, Msg, Events, R, Html.Elements>(
      component,
      // Leaf's props are plain values, never an Effect that produces them, which
      // `PropsInput` can't tell from a generic `Props`.
      props as Component.PropsInput<Props>,
      container,
      {
        head: false,
        ...options,
      },
    ).pipe(Effect.provide(documentContextFor(container.ownerDocument)));
    return devLog ? Effect.provideService(mounted, MessageLog, devLog) : mounted;
  });

/** Runs `then` once the draw a `setProps` or `send` just started has committed, where
 *  no view transition holds the commit back (above). */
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
export function keepAcross(
  scope: Element,
  { standIns = [], ...keep }: Keep = {},
  latest?: () => void,
) {
  let pending:
    | { restore: ReturnType<typeof holdFocus>; drawn: Promise<void> }
    | undefined;
  let captured:
    | { restore: ReturnType<typeof holdFocus>; stays: Element | null }
    | undefined;
  let commitWaiters: Array<() => void> = [];
  const latestDrawn = () => pending?.drawn;
  return {
    /** Synchronously capture focus by `keep.key` BEFORE Effect UI mutates DOM;
     *  paired with `commit()` once the DOM update has actually committed. */
    capture() {
      const restore = holdFocus(scope, keep) ?? captured?.restore ?? null;
      const stays = restore && focused(readAtom) === scope ? deepFocus() : null;
      captured = { restore, stays };
    },
    /** Restore captured focus and invoke `latest` strictly AFTER DOM commit. */
    commit() {
      const held = captured;
      captured = undefined;
      if (held && (!held.stays || deepFocus() !== held.stays))
        held.restore?.(...standIns);
      latest?.();
      if (commitWaiters.length) {
        const waiters = commitWaiters;
        commitWaiters = [];
        for (const resolve of waiters) resolve();
      }
    },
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
    committed: (): Promise<void> => {
      if (pending) return pending.drawn;
      if (captured)
        return new Promise<void>((resolve) => {
          commitWaiters.push(resolve);
        });
      return Promise.resolve();
    },
    cancel() {
      pending = undefined;
      captured = undefined;
      if (commitWaiters.length) {
        const waiters = commitWaiters;
        commitWaiters = [];
        for (const resolve of waiters) resolve();
      }
    },
  };
}

let chromeMounts = 0;

/** A view of the runtime's own chrome (`mountChrome`), drawn with `Props` and given
 *  messages of `Msg`. */
export type ChromeView<Props, Msg = never> = {
  draw(props: Props): Promise<void>;
  send(message: Msg): Promise<void>;
  committed(): Promise<void>;
  close(): void;
};

/** A reactive view of the runtime's own chrome (`mountChrome` with a props atom). */
export type ReactiveChromeView = Pick<ChromeView<never>, "committed" | "close">;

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

/** A view of the runtime's own chrome that asks only for `AtomRegistry`, drawn into
 *  `container`, an empty node the caller owns.
 *
 *  Pass `props` (an `Atom.Atom<Props>`) to mount a reactive chrome root whose view
 *  follows `props` via `UiAtom.share`: it mounts synchronously from the atom's current
 *  value, keeps focus across every reactive flush (`keepAcross`, with `keep`), calls
 *  `beforeDraw` synchronously when `props` updates before the flush and `latest` once
 *  the latest draw commits, and exposes `committed()` and `close()`.
 *
 *  Without `props`, `draw(props)` mounts `component` on its first call and pushes props
 *  on each later one (`ChromeView`). Both paths share one `onEmit` error boundary,
 *  one failure fallback, `markInputNodes`, `keepAcross`, and a root `Scope`. */
export function mountChrome<Props, Model, Msg, Events>(
  component: ChromeComponent<Props, Model, Msg, Events>,
  container: Element,
  options: ChromeMountOptions<Events> & {
    props: Atom.Atom<Props>;
    beforeDraw?: (props: Props) => void;
  },
): ReactiveChromeView;
export function mountChrome<Props, Model, Msg, Events>(
  component: ChromeComponent<Props, Model, Msg, Events>,
  container: Element,
  options?: ChromeMountOptions<Events>,
): ChromeView<Props, Msg>;
export function mountChrome<Props, Model, Msg, Events>(
  component: ChromeComponent<Props, Model, Msg, Events>,
  container: Element,
  {
    props: propsAtom,
    beforeDraw,
    onFailure,
    keep,
    latest,
    onEmit,
  }: ChromeMountOptions<Events> & {
    props?: Atom.Atom<Props>;
    beforeDraw?: (props: Props) => void;
  } = {},
): ChromeView<Props, Msg> | ReactiveChromeView {
  const scope = Scope.makeUnsafe();
  const keeper = keepAcross(container, keep, latest);
  const mountOptions = (): { key: string } & Pick<
    BrowserHost.MountOptions<Html.Elements, never, Events>,
    "onEmit" | "fallback"
  > => ({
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
  });
  if (propsAtom) {
    const { registry } = documentRuntimeFor(container.ownerDocument);
    const share = UiAtom.share(propsAtom, {
      name: `${component.definition.name}Props`,
    });
    const Message = UiSchema.TaggedEnum({ Emit: { event: component.events } });
    const emit = (event: Events) => Message.Emit({ event });
    const ReactiveChrome = Html.component({
      name: `${component.definition.name}Root`,
      props: Schema.Struct({}),
      model: Schema.Null,
      message: Message,
      events: component.events,
      reads: { props: share },
    }).make({
      init: () => null,
      update: { Emit: ($, { event }) => $.emit(event) },
      view: (h) => component(h, { key: "chrome", props: h.reads.props, onEmit: emit }),
    });
    markInputNodes(registry.get(propsAtom));
    Effect.runSync(
      mountRoot(ReactiveChrome, {}, container, mountOptions()).pipe(
        Scope.provide(scope),
      ),
    );
    const stop = registry.subscribe(propsAtom, (next) => {
      markInputNodes(next);
      beforeDraw?.(next);
      void keeper.drawn();
    });
    return {
      committed: () => afterDraw(keeper.committed),
      close: () => {
        stop();
        keeper.cancel();
        void Effect.runFork(Scope.close(scope, Exit.void));
      },
    };
  }
  let root: Renderer.Root<Model, Msg, Props> | null = null;
  return {
    draw(props: Props): Promise<void> {
      markInputNodes(props);
      if (root) {
        root.setProps(props);
        return keeper.drawn();
      }
      root = Effect.runSync(
        mountRoot(component, props, container, mountOptions()).pipe(
          Scope.provide(scope),
        ),
      );
      return Promise.resolve();
    },
    send(message: Msg): Promise<void> {
      if (!root) return Promise.resolve();
      root.send(message);
      return keeper.drawn();
    },
    committed: keeper.committed,
    // Closing takes the view's nodes away at once and lets each of its Mounts finish
    // letting go after, as one holding a library's element may take a while to. A draw
    // it overtakes never commits, so its hold goes too.
    close: () => {
      keeper.cancel();
      void Effect.runFork(Scope.close(scope, Exit.void));
    },
  };
}

/** Marks every DOM node reachable through `value` (or its arrays and plain records) for
 *  reference equality with `Equal.byReferenceUnsafe`. Effect UI compares props and Mount
 *  args that differ by reference with `Equal.equals`, which walks arrays and records into
 *  what they hold and would compare two DOM nodes by every property they reach — covering
 *  the document and throwing on getters such as an SVG length's. `mountChrome` calls this
 *  before handing props to Effect UI, since chrome adopts nodes its owner keeps, such as
 *  an editor holding the user's words; a widget's props hold data. */
/** Mark each DOM node `value` holds, through its arrays and plain objects, to compare
 *  as itself: Effect UI compares props that differ by reference structurally, and
 *  a node compared so is walked through everything it holds. */
export function markInputNodes(value: unknown): void {
  const seen = new WeakSet<object>();
  function visit(current: unknown): void {
    if (current === null || typeof current !== "object" || seen.has(current)) return;
    seen.add(current);
    if (isNode(current)) {
      Equal.byReferenceUnsafe(current);
    } else if (Array.isArray(current)) {
      for (let index = 0; index < current.length; index++) visit(current[index]);
    } else {
      const prototype = Object.getPrototypeOf(current);
      if (prototype === Object.prototype || prototype === null) {
        const record = current as Record<string, unknown>;
        for (const key of Object.keys(record)) visit(record[key]);
      }
    }
  }
  visit(value);
}

const Nodes = Schema.Array(SameNode);
const takeOut = (element: Element, nodes: readonly Node[]) => {
  for (const node of nodes) if (node.parentNode === element) element.removeChild(node);
};

/** The work of `Adopt`, which a Mount that adds its own bookkeeping, as a thread's
 *  retained words (transcript.ts) do, runs on its element: it keeps the nodes each of
 *  `changes` names as `element`'s leading children, in order, and takes out each node a
 *  change stops naming. As the Mount ends it hands every node it still holds to
 *  `release`, which by default takes it out too. `placing` hears each change before it
 *  places anything. A node that can't stand there, as an attribute or one holding the
 *  element, ends the Mount, as a widget's failure reports it, unless `failed` hears it,
 *  and the nodes after it stay out. */
export const adoptNodes = (
  element: Element,
  changes: Stream.Stream<{ readonly nodes: readonly Node[] }>,
  {
    release = (nodes) => takeOut(element, nodes),
    placing,
    placed,
    failed,
  }: {
    release?: (nodes: readonly Node[]) => void;
    placing?: (nodes: readonly Node[]) => void;
    placed?: (nodes: readonly Node[]) => void;
    failed?: (error: unknown) => void;
  } = {},
) => {
  // Each node an arg names, and what it put in the element: itself, or a fragment's
  // children, which leave the fragment as they are placed.
  let held = new Map<Node, readonly Node[]>();
  const placedBy = (node: Node) =>
    held.get(node) ??
    (node.nodeType === node.DOCUMENT_FRAGMENT_NODE ? [...node.childNodes] : [node]);
  return Stream.runForEach(changes, ({ nodes }) =>
    Effect.sync(() => {
      placing?.(nodes);
      const next = new Map(nodes.map((node) => [node, placedBy(node)] as const));
      takeOut(
        element,
        [...held].flatMap(([node, placedNodes]) => (next.has(node) ? [] : placedNodes)),
      );
      held = next;
      const ordered = [...next.values()].flat();
      if (!failed) {
        leadChildren(element, ordered);
        placed?.(ordered);
        return;
      }
      try {
        leadChildren(element, ordered);
        placed?.(ordered);
      } catch (error) {
        failed(error);
      }
    }),
  ).pipe(
    Effect.ensuring(Effect.sync(() => release([...held.values()].flat()))),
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
 *  them standing. A node that can't stand there is reported, and the view draws on.
 *
 *  The element draws no children of its own, or always draws at least one: Effect UI
 *  empties an element whose drawn children all go (its host sets `textContent`), which
 *  would take the adopted nodes with them. */
export const Adopt = Mount.make(
  "Adopt",
  { args: { nodes: Nodes }, beforeCommit: true },
  (element: Element, _args, changes) =>
    adoptNodes(element, changes, {
      failed: (error) => queueMicrotask(() => reportError(error)),
    }),
);
