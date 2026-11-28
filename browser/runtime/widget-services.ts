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
     (`"reply"`); a reader that draws no box for it leaves them on the thread. A
     thread Threads no longer lists opens nothing.
   - `StartThread` starts a thread with `text`, about `anchor` (`events.md`,
     "Anchors"), or about the whole page without one, and leaves the user on it as a
     send from Leaf's own comment box does, with the page where it stands. It
     succeeds with the delivery as `RecordAction` does, `unrecorded` where Leaf
     started nothing, as for empty `text` or off Leaf.
   - `ReplyInThread` replies `text` in the thread `thread` names, by its id or its
     `key`, as a send from its reply box does, which reopens a resolved thread.
     `attempt` is a draft's, as for `RecordAction`. It succeeds with the delivery as
     `RecordAction` does, `unrecorded` where Leaf sent nothing, as for empty `text`, a
     thread the page doesn't hold, or off Leaf.
   - `ResolveThread` resolves the thread `thread` names, or reopens it where
     `resolved` is false, as its Resolve and Reopen do. It succeeds with the delivery
     as `RecordAction` does, `unrecorded` where Leaf sent nothing, as for a thread
     that already stands as asked.
   - `ReactToMessage` puts the reaction `emoji` on the message whose `key` is
     `message` in the thread `thread` names, or takes it off where `on` is false: the
     state asked for, not a toggle, so a control drawn from a stale reading can't
     undo another change. It succeeds with the delivery as `RecordAction` does,
     `unrecorded` where Leaf sent nothing, as for a reaction that already stands as
     asked or one the message doesn't take.
   - `ShowHeld` shows what the element's `HeldReading`s hold back, since the reader
     asked to see it (held-news.js, `showHeldReadings`). */
import { Command, Effect, Schema } from "/vendor/effect-ui.js";
import { mounted, type MountedApplication } from "./host/mounted.js";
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

export class ReplyInThread extends Command.Service<ReplyInThread>()(
  "leaf/ReplyInThread",
  {
    args: {
      thread: Schema.String,
      text: Schema.String,
      attempt: Schema.optional(Schema.String),
    },
    success: Delivery,
  },
) {}

export class ResolveThread extends Command.Service<ResolveThread>()(
  "leaf/ResolveThread",
  { args: { thread: Schema.String, resolved: Schema.Boolean }, success: Delivery },
) {}

export class ReactToMessage extends Command.Service<ReactToMessage>()(
  "leaf/ReactToMessage",
  {
    args: {
      thread: Schema.String,
      message: Schema.String,
      emoji: Schema.String,
      on: Schema.Boolean,
    },
    success: Delivery,
  },
) {}

export class ShowHeld extends Command.Service<ShowHeld>()("leaf/ShowHeld", {}) {}

/** Send what `sent` sends, and wait for what became of it: Leaf's answer is a promise
 *  of the admitted event, or of null where the server refused it, and none where Leaf
 *  sent nothing. */
const delivered = (sent: () => Promise<unknown> | null | undefined) =>
  Effect.promise(async () => {
    const answer = sent();
    if (!answer) return "unrecorded" as const;
    return (await answer) ? ("admitted" as const) : ("refused" as const);
  });

/** Provide Leaf's services for the widget `element` to an effect, as
 *  `effect.pipe(leafServices(element))`. Each is the implementation `X.toLayer(fn)`
 *  would hold, provided as it stands: building a Layer on every mount cost each widget
 *  more than its own first draw. */
export const leafServices =
  (element: Element) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(RecordAction, (args) =>
        delivered(() => sendGesture(element, "lf-action", stripUndefined(args))),
      ),
      Effect.provideService(TakeBack, (args) =>
        delivered(() => sendGesture(element, "lf-undo", stripUndefined(args))),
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
        delivered(
          () =>
            mounted()?.startThread({
              text,
              ...(anchor && { anchor: anchor as Anchor }),
            })?.delivery,
        ),
      ),
      Effect.provideService(ReplyInThread, ({ thread, text, attempt }) =>
        delivered(() =>
          mounted()?.threadActions.reply(thread, text, attempt ? { attempt } : {}),
        ),
      ),
      Effect.provideService(ResolveThread, ({ thread, resolved }) =>
        delivered(() => mounted()?.threadActions.setResolved(thread, resolved)),
      ),
      Effect.provideService(ReactToMessage, ({ thread, message, emoji, on }) =>
        delivered(() =>
          mounted()?.threadActions.setReaction(thread, message, emoji, on),
        ),
      ),
      Effect.provideService(ShowHeld, () =>
        Effect.sync(() => {
          mounted()?.showHeldReadings(element);
        }),
      ),
    );

const stripUndefined = (args: object) =>
  Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
