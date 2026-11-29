/* What a widget written as an Effect UI component asks of Leaf, as Command services
   (`Command.Service`): a component issues one with `$.run(X.make(args))`, and the
   element `defineWidget` defines provides `leafServices(element)`, so the call reaches
   the Leaf that hosts that element. A test or a story provides a fake instead
   (`X.toLayer(fn)`), with no page.

   This module and the adapter load in any document (portable-api.js), so a portable
   widget draws on a page without Leaf. So the module imports statically only what
   portable-api.js re-exports, the library (`lib/`) and `host/mounted.js`, which
   imports nothing, and it imports nothing dynamically. A service either speaks the
   widget protocol, which a page without Leaf hears nothing of, or calls what portable-
   api.js exports, or reads the application `mounted()` gives, as `mountApplication`
   sets it, and does nothing where that is null. Each runs in the task of the input
   that asked.

   Each service makes one of the widget protocol's calls (module-widgets.md) or
   does what a function of Leaf's does, as its entry says:

   - `RecordAction` is `lf-action`. Its success is the delivery Leaf gives the event:
     `admitted` once the server admits it, `refused` where the server refuses it and
     Leaf sets the server's state again, and `unrecorded` where nothing recorded it,
     because the verb is unavailable or the page runs without Leaf. Leaf has set the
     new `state` before the Command runs to its end, so a component that draws from
     `state` maps the delivery to nothing.
   - `TakeBack` is `lf-undo`: it takes back the action in force for `verb`, or for
     one of its units, and succeeds with the delivery as `RecordAction` does.
   - `OpenObligation` takes the user to the obligation whose id is `id` where it is
     answered, as a row of On Me does: an update or a to-do at its row, a question
     asked in words at its message, and any other where the On Me walk would arrive.
     An obligation the page no longer holds opens nothing.
   - `NextOnMe` steps to the next obligation waiting on the user within `within`, as
     `m` steps through On Me.
   - `NavigateToDatum` reveals the datum `key` names through the element's reference
     attribute `reference`, as `navigateToDatum` does, announcing `success` or
     `missing`. Focus stays where the user is, unless `focus` takes it to the datum,
     as a followed link takes it to its destination.
   - `Announce` is `lf-announce`: words a listener should hear now.
   - `KeepInTab` writes a string through `tabStore.set` and drops its result: how the
     user looks at the widget, kept for this tab, which the widget's inputs read back
     with `tabStore.get`.
   - `OpenThread` opens the thread `thread` names, by its id or its `key`, where Leaf
     opens it, as a margin mark does: inline, in the page's primary reader or in
     Threads. `part` puts the user on the thread (`"thread"`) or in its reply box
     (`"reply"`), which a reader drawing no box for it, as a resolved card draws
     none, leaves them on the thread. A thread Threads no longer lists opens
     nothing.
   - `StartThread` starts a thread with `text`, about `anchor` (`events.md`,
     "Anchors"), or about the whole page without one, and leaves the user on it as a
     send from Leaf's own comment box does, with the page where it stands. It
     succeeds with the delivery as `RecordAction` does, `unrecorded` where Leaf
     started nothing, as for empty `text` or off Leaf.
   - `ShowHeld` shows what the element's `HeldReading`s hold back, since the reader
     asked to see it (held-news.js, `showHeldReadings`). */
import {
  BrowserHost,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Schema,
} from "/vendor/effect-ui.js";
import { mounted, type MountedApplication } from "./host/mounted.js";
import { focusDestination } from "./dom/focus.js";
import { tabStore } from "./state/tab-store.js";
import { ANNOUNCE, sendGesture } from "./lib/widget-events.js";

/** Where a thread a widget starts stands (`events.md`, "Anchors"). */
type Anchor = NonNullable<Parameters<MountedApplication["startThread"]>[0]["anchor"]>;

/** What became of a recorded gesture. */
const Delivery = Schema.Literals(["admitted", "refused", "unrecorded"]);

export class RecordAction extends Command.Service<RecordAction>()("leaf/RecordAction", {
  args: {
    verb: Schema.String,
    detail: Schema.Record(Schema.String, Schema.Unknown),
    says: Schema.optional(Schema.String),
    attempt: Schema.optional(Schema.String),
  },
  success: Delivery,
}) {}

export class TakeBack extends Command.Service<TakeBack>()("leaf/TakeBack", {
  args: { verb: Schema.String, unit: Schema.optional(Schema.String) },
  success: Delivery,
}) {}

export class OpenObligation extends Command.Service<OpenObligation>()(
  "leaf/OpenObligation",
  { args: { id: Schema.String } },
) {}

export class NextOnMe extends Command.Service<NextOnMe>()("leaf/NextOnMe", {
  args: { within: Schema.instanceOf(Element) },
}) {}

export class NavigateToDatum extends Command.Service<NavigateToDatum>()(
  "leaf/NavigateToDatum",
  {
    args: {
      reference: Schema.String,
      key: Schema.String,
      success: Schema.String,
      missing: Schema.String,
      focus: Schema.optional(Schema.Boolean),
    },
  },
) {}

export class Announce extends Command.Service<Announce>()("leaf/Announce", {
  args: { words: Schema.String },
}) {}

export class KeepInTab extends Command.Service<KeepInTab>()("leaf/KeepInTab", {
  args: { key: Schema.String, value: Schema.String },
}) {}

export class OpenThread extends Command.Service<OpenThread>()("leaf/OpenThread", {
  args: { thread: Schema.String, part: Schema.Literals(["thread", "reply"]) },
}) {}

export class StartThread extends Command.Service<StartThread>()("leaf/StartThread", {
  args: {
    text: Schema.String,
    anchor: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  },
  success: Delivery,
}) {}

export class ShowHeld extends Command.Service<ShowHeld>()("leaf/ShowHeld", {}) {}

export type HostedSample = Awaited<ReturnType<MountedApplication["mountSample"]>>;
const HostedSample = Schema.declare(
  (value): value is HostedSample =>
    typeof value === "object" &&
    value !== null &&
    "ready" in value &&
    "destroy" in value &&
    typeof value.destroy === "function",
);

const sampleFrame = {
  frame: Schema.instanceOf(HTMLIFrameElement),
  window: Schema.Boolean,
};

/** Mount a sample immediately or when its frame comes near. The mount starts in the
 *  near callback so its fit belongs to the gesture that brought the frame into view. */
export class MountSample extends Command.Service<MountSample>()("leaf/MountSample", {
  args: {
    ...sampleFrame,
    template: Schema.String,
    lifetime: Schema.instanceOf(AbortSignal),
    near: Schema.Boolean,
    starting: Schema.declare(
      (value): value is () => boolean => typeof value === "function",
    ),
  },
  success: HostedSample,
  error: Schema.Unknown,
}) {}

/** Return to an external element or to a drawn opener named by its Html.ref key. */
export class ReturnFocus extends Command.Service<ReturnFocus>()("leaf/ReturnFocus", {
  args: { at: Schema.Union([Schema.instanceOf(Element), Schema.String]) },
}) {}

const returnFocus = (element: Element) => {
  focusDestination(element, "return");
};
const returnHost = { ...BrowserHost.htmlHost, focus: returnFocus };
const afterDraw = Effect.callback<void>((resume) => {
  queueMicrotask(() => resume(Effect.void));
});

/** Send a gesture on `element` and wait for what became of it. */
const send = (
  element: Element,
  type: "lf-action" | "lf-undo",
  detail: Record<string, unknown>,
) =>
  Effect.promise(async () => {
    const delivery = sendGesture(element, type, detail);
    if (!delivery) return "unrecorded" as const;
    return (await delivery) ? ("admitted" as const) : ("refused" as const);
  });

/** Every service a widget may ask of Leaf, which `leafServices` provides. */
export type LeafServices =
  | RecordAction
  | TakeBack
  | OpenObligation
  | NextOnMe
  | NavigateToDatum
  | Announce
  | KeepInTab
  | OpenThread
  | StartThread
  | ShowHeld
  | MountSample
  | ReturnFocus;

/** Provide Leaf's services for the widget `element` to an effect, as
 *  `effect.pipe(leafServices(element))`. Each is the implementation `X.toLayer(fn)`
 *  would hold, provided as it stands: building a Layer on every mount cost each widget
 *  more than its own first draw. */
export const leafServices =
  (element: Element) =>
  <A, E>(effect: Effect.Effect<A, E, LeafServices>): Effect.Effect<A, E> =>
    effect.pipe(
      Effect.provideService(RecordAction, (args) =>
        send(element, "lf-action", stripUndefined(args)),
      ),
      Effect.provideService(TakeBack, (args) =>
        send(element, "lf-undo", stripUndefined(args)),
      ),
      Effect.provideService(OpenObligation, ({ id }) =>
        Effect.sync(() => {
          void mounted()?.openObligation(id);
        }),
      ),
      Effect.provideService(NextOnMe, ({ within }) =>
        Effect.sync(() => {
          void mounted()?.nextObligation({ within });
        }),
      ),
      Effect.provideService(
        NavigateToDatum,
        ({ reference, key, success, missing, focus = false }) =>
          Effect.sync(() => {
            mounted()?.navigateToDatum(element, reference, key, {
              focus,
              success,
              missing,
            });
          }),
      ),
      Effect.provideService(Announce, ({ words }) =>
        Effect.sync(() => {
          window.dispatchEvent(new CustomEvent(ANNOUNCE, { detail: words }));
        }),
      ),
      Effect.provideService(KeepInTab, ({ key, value }) =>
        Effect.sync(() => {
          tabStore.set(key, value);
        }),
      ),
      Effect.provideService(OpenThread, ({ thread, part }) =>
        Effect.sync(() => {
          void mounted()?.openThread(thread, { part });
        }),
      ),
      Effect.provideService(StartThread, ({ text, anchor }) =>
        Effect.promise(async () => {
          const started = mounted()?.startThread({
            text,
            ...(anchor && { anchor: anchor as Anchor }),
          });
          if (!started) return "unrecorded" as const;
          return (await started.delivery)
            ? ("admitted" as const)
            : ("refused" as const);
        }),
      ),
      Effect.provideService(
        MountSample,
        ({ frame, template, window, lifetime, near, starting }) =>
          Effect.tryPromise({
            try: async (signal) => {
              const app = mounted();
              if (!app) throw new Error("No Leaf page to host this sample");
              const start = async () => {
                signal.throwIfAborted();
                lifetime.throwIfAborted();
                const expanded = starting();
                const host = await app.mountSample(frame, {
                  template,
                  window: window || expanded,
                });
                const destroy = () => {
                  void host.ready.catch(() => {});
                  void host.destroy().catch(() => {});
                };
                if (lifetime.aborted || signal.aborted) {
                  destroy();
                  throw (lifetime.aborted ? lifetime : signal).reason;
                }
                lifetime.addEventListener("abort", destroy, { once: true });
                return host;
              };
              if (!near) return start();
              signal.throwIfAborted();
              lifetime.throwIfAborted();
              return new Promise<HostedSample>((resolve, reject) => {
                let stop: (() => void) | undefined;
                const cancel = () => {
                  stop?.();
                  reject(signal.reason);
                };
                stop = app.whenSampleNear(frame, window, () => {
                  signal.removeEventListener("abort", cancel);
                  resolve(start());
                });
                if (stop) signal.addEventListener("abort", cancel, { once: true });
              });
            },
            catch: (error) => error,
          }),
      ),
      Effect.provideService(ReturnFocus, ({ at }) => {
        if (typeof at !== "string") return Effect.sync(() => returnFocus(at));
        // HtmlCommand resolves the existing opener's ref. Its default host names
        // every placement a move, which can reveal held content on returning.
        return Effect.andThen(
          afterDraw,
          HtmlCommand.focus(Html.ref(at, "button"), () => Component.noop).effect.pipe(
            Effect.provideService(Html.Host, returnHost),
          ),
        );
      }),
      Effect.provideService(ShowHeld, () =>
        Effect.sync(() => {
          mounted()?.showHeldReadings(element);
        }),
      ),
    );

const stripUndefined = (args: object) =>
  Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
