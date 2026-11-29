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
     asked to see it (held-news.js, `showHeldReadings`).
   - `KeepView` shows and remembers the authored member of this widget as `keepView`
     does. An optional leaving member stays visible for its exit.
   - `FocusDestination` and `RevealElement` move focus and scroll to authored
     destinations. A node the component draws uses `HtmlCommand` instead.
   - `HoldWidget` sends `lf-hold` until its `complete` promise settles.
   - `LayoutChanged` sends `lf-layout` once the widget has rearranged its parts. */
import { Command, Effect, Schema } from "/vendor/effect-ui.js";
import { mounted, type MountedApplication } from "./host/mounted.js";
import { tabStore } from "./state/tab-store.js";
import { focusDestination } from "./dom/focus.js";
import { scrollIntoView } from "./readings/landing-scroll.js";
import { ANNOUNCE, HOLD, layoutChanged, sendGesture } from "./lib/widget-events.js";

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

/** Show and remember an authored member, keeping an outgoing member visible in flight. */
export class KeepView extends Command.Service<KeepView>()("leaf/KeepView", {
  args: {
    member: Schema.NullOr(Schema.instanceOf(Element)),
    leaving: Schema.optional(Schema.NullOr(Schema.instanceOf(Element))),
  },
}) {}

/** Put the user on an authored destination. Drawn controls use HtmlCommand.focus. */
export class FocusDestination extends Command.Service<FocusDestination>()(
  "leaf/FocusDestination",
  { args: { target: Schema.instanceOf(HTMLElement) } },
) {}

/** Reveal an authored destination or the widget's own element. */
export class RevealElement extends Command.Service<RevealElement>()(
  "leaf/RevealElement",
  {
    args: {
      target: Schema.instanceOf(Element),
      block: Schema.Literals(["start", "nearest"]),
    },
  },
) {}

/** Keep revisions and Undo from replacing the nodes under a user's drag. */
export class HoldWidget extends Command.Service<HoldWidget>()("leaf/HoldWidget", {
  args: { complete: Schema.instanceOf(Promise) },
}) {}

/** Tell Leaf that the widget rearranged its contents. */
export class LayoutChanged extends Command.Service<LayoutChanged>()(
  "leaf/LayoutChanged",
  {},
) {}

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
  | KeepView
  | FocusDestination
  | RevealElement
  | HoldWidget
  | LayoutChanged;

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
      Effect.provideService(ShowHeld, () =>
        Effect.sync(() => {
          mounted()?.showHeldReadings(element);
        }),
      ),
      Effect.provideService(KeepView, ({ member, leaving }) =>
        Effect.sync(() => mounted()?.keepView(element, member, leaving)),
      ),
      Effect.provideService(FocusDestination, ({ target }) =>
        Effect.sync(() => {
          focusDestination(target, "move");
        }),
      ),
      Effect.provideService(RevealElement, ({ target, block }) =>
        Effect.sync(() => {
          scrollIntoView(target, { block, behavior: "smooth" });
        }),
      ),
      Effect.provideService(HoldWidget, ({ complete }) =>
        Effect.sync(() => {
          element.dispatchEvent(
            Object.assign(new Event(HOLD, { bubbles: true, composed: true }), {
              complete,
            }),
          );
        }),
      ),
      Effect.provideService(LayoutChanged, () =>
        Effect.sync(() => layoutChanged(element)),
      ),
    );

const stripUndefined = (args: object) =>
  Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
