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
   sets it, and where that is null does nothing, or fails where it asks for an
   answer. Each runs in the task of the input that asked.

   Each service makes one of the widget protocol's calls (module-widgets.md) or
   does what a function of Leaf's does, as its entry says:

   - `RecordAction` is `lf-action`. Its success is the delivery Leaf gives the event:
     `admitted` once the server admits it, `refused` where the server refuses it and
     Leaf sets the server's state again, and `unrecorded` where nothing recorded it,
     because the verb is unavailable or the page runs without Leaf. Leaf has set the
     new `state` before the Command runs to its end, so a component that draws from
     `state` maps the delivery to nothing.
   - `SendDraft` records `verb` and `detail` as `RecordAction` does, for the words
     the draft named `draft` holds (records/drafts.js, `draft`). The action goes under
     the attempt of the draft's current words, so a resend after a reload is the same
     gesture, and the draft reads empty while the action travels. It succeeds with
     `admitted` once the server admits the action, which settles those words; with
     `refused` where the draft holds words to send again afterwards, as the words a
     refusal gave back or newer ones; and with `unrecorded` where the draft holds
     none, as once another tab sent or discarded them, or off Leaf.
   - `TakeBack` is `lf-undo`: it takes back the action in force for `verb`, or for
     one of its units, and succeeds with the delivery as `RecordAction` does.
   - `OpenObligation` takes the user to the obligation whose id is `id` where it is
     answered, as a row of On Me does: an update or a to-do at its row, a question
     asked in words at its message, and any other where the On Me walk would arrive.
     An obligation the page no longer holds opens nothing.
   - `NextOnMe` steps to the next obligation waiting on the user within `within`, as
     `m` steps through On Me.
   - `NavigateToDatum` reveals the datum `key` names through the element's reference
     attribute `reference` (features/anchor-travel.js, `navigateToDatum`), announcing
     `success` or `missing`. Focus stays where the user is, unless `focus` takes it to the datum,
     as a followed link takes it to its destination.
   - `Announce` is `lf-announce`: words a listener should hear now.
   - `KeepInTab` keeps `value` for this tab under `name`, a name of the element's own
     (state/tab-store.js, `widgetKey`), or clears it with null. The widget's inputs read
     it back with `keptInTab(element, name)`.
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
     asked to see it (held-news.js, `showHeldReadings`).

   Four services ask the page's server for an answer and send once, never retrying,
   since a request may have had its effect, as a generation its charge. Each
   succeeds with the answer, and fails in the error channel with an `Error` whose
   message says why in words a widget can show, as where the page isn't live or Leaf
   doesn't serve it:

   - `Generate` asks the host's model for a response to `input`, under
     `instructions`, matching the JSON Schema `schema` (llm-api.js).
   - `FetchFromConnection` reads `path` from the origin the host granted the page as
     `connection`, and succeeds with the upstream's `{status, headers, body}`, an
     HTTP error included (http-api.js).
   - `ReadFile` reads the file the page binds as `binding` (file-api.js, `readFile`).
   - `SaveFile` writes `text` to that file only while it is still at `revision`. A
     refusal in the server's words, which wrote nothing, is a success,
     `{refused, current}`, and a failure means the save may have reached the file
     (file-api.js, `saveFile`). */
import { Command, Effect, Layer, Schema, Scope } from "/vendor/effect-ui.js";
import { mounted, type MountedApplication } from "./host/mounted.js";
import { tabStore, widgetKey } from "./state/tab-store.js";
import { ANNOUNCE, sendGesture } from "./lib/widget-events.js";
import { exceptionError } from "./lib/exception.js";

/** Where a thread a widget starts stands (`events.md`, "Anchors"). */
type Anchor = NonNullable<Parameters<MountedApplication["startThread"]>[0]["anchor"]>;
/** The JSON Schema a generation's response matches. */
type GenerationSchema = Parameters<MountedApplication["generate"]>[0]["schema"];

/** What became of a recorded gesture. */
const Delivery = Schema.Literals(["admitted", "refused", "unrecorded"]);

/** Why a request got no answer, in words a widget can show. */
const Failure = Schema.instanceOf(Error);

/** A file the page binds, as its server answers it. */
const BoundFile = Schema.Struct({
  label: Schema.String,
  text: Schema.String,
  revision: Schema.String,
});

export class RecordAction extends Command.Service<RecordAction>()("leaf/RecordAction", {
  args: {
    verb: Schema.String,
    detail: Schema.Record(Schema.String, Schema.Unknown),
    says: Schema.optional(Schema.String),
    attempt: Schema.optional(Schema.String),
  },
  success: Delivery,
}) {}

export class SendDraft extends Command.Service<SendDraft>()("leaf/SendDraft", {
  args: {
    draft: Schema.String,
    verb: Schema.String,
    detail: Schema.Record(Schema.String, Schema.Unknown),
    says: Schema.optional(Schema.String),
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
  args: { name: Schema.String, value: Schema.NullOr(Schema.String) },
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

export class Generate extends Command.Service<Generate>()("leaf/Generate", {
  args: {
    input: Schema.String,
    instructions: Schema.optional(Schema.String),
    schema: Schema.Record(Schema.String, Schema.Unknown),
  },
  success: Schema.Struct({
    value: Schema.Unknown,
    model: Schema.String,
    usage: Schema.Struct({
      inputTokens: Schema.NullOr(Schema.Number),
      outputTokens: Schema.NullOr(Schema.Number),
    }),
    durationMs: Schema.Number,
  }),
  error: Failure,
}) {}

export class FetchFromConnection extends Command.Service<FetchFromConnection>()(
  "leaf/FetchFromConnection",
  {
    args: { connection: Schema.String, path: Schema.String },
    success: Schema.Struct({
      status: Schema.Number,
      headers: Schema.Record(Schema.String, Schema.String),
      body: Schema.String,
    }),
    error: Failure,
  },
) {}

export class ReadFile extends Command.Service<ReadFile>()("leaf/ReadFile", {
  args: { binding: Schema.String },
  success: BoundFile,
  error: Failure,
}) {}

export class SaveFile extends Command.Service<SaveFile>()("leaf/SaveFile", {
  args: { binding: Schema.String, revision: Schema.String, text: Schema.String },
  success: Schema.Union([
    BoundFile,
    Schema.Struct({ refused: Schema.String, current: Schema.NullOr(BoundFile) }),
  ]),
  error: Failure,
}) {}

/** Send what `sent` sends, and wait for what became of it: Leaf's answer is a promise
 *  of the admitted event, or of null where the server refused it, and none where Leaf
 *  sent nothing. */
const delivered = (sent: () => Promise<unknown> | null | undefined) =>
  Effect.promise(async () => {
    const answer = sent();
    if (!answer) return "unrecorded" as const;
    return (await answer) ? ("admitted" as const) : ("refused" as const);
  });

/** What `asked` answers of the mounted application, or why it gave no answer. Off Leaf,
 *  nothing can answer. */
const requested = <A>(asked: (application: MountedApplication) => Promise<A>) =>
  Effect.tryPromise({
    try: () => {
      const application = mounted();
      if (!application) throw new Error("Leaf isn't serving this page.");
      return asked(application);
    },
    catch: exceptionError,
  });

/** Every service a widget may ask of Leaf, which `leafServices` provides. */
export type LeafServices =
  | RecordAction
  | SendDraft
  | TakeBack
  | OpenObligation
  | NextOnMe
  | NavigateToDatum
  | Announce
  | KeepInTab
  | OpenThread
  | StartThread
  | ReplyInThread
  | ResolveThread
  | ReactToMessage
  | ShowHeld
  | Generate
  | FetchFromConnection
  | ReadFile
  | SaveFile;

// Built once for the 12 services that depend on no element; `leafServices(element)`
// merges this shared context and adds only the 6 element-bound services per mount.
const staticServices = Effect.runSync(
  Layer.buildWithScope(
    Layer.mergeAll(
      OpenObligation.toLayer(({ id }) =>
        Effect.sync(() => {
          void mounted()?.openObligation(id);
        }),
      ),
      NextOnMe.toLayer(({ within }) =>
        Effect.sync(() => {
          void mounted()?.nextObligation({ within });
        }),
      ),
      Announce.toLayer(({ words }) =>
        Effect.sync(() => {
          window.dispatchEvent(new CustomEvent(ANNOUNCE, { detail: words }));
        }),
      ),
      OpenThread.toLayer(({ thread, part }) =>
        Effect.sync(() => {
          void mounted()?.openThread(thread, { part });
        }),
      ),
      StartThread.toLayer(({ text, anchor }) =>
        delivered(
          () =>
            mounted()?.startThread({
              text,
              ...(anchor && { anchor: anchor as Anchor }),
            })?.delivery,
        ),
      ),
      ReplyInThread.toLayer(({ thread, text, attempt }) =>
        delivered(() =>
          mounted()?.threadActions.reply(thread, text, attempt ? { attempt } : {}),
        ),
      ),
      ResolveThread.toLayer(({ thread, resolved }) =>
        delivered(() => mounted()?.threadActions.setResolved(thread, resolved)),
      ),
      ReactToMessage.toLayer(({ thread, message, emoji, on }) =>
        delivered(() =>
          mounted()?.threadActions.setReaction(thread, message, emoji, on),
        ),
      ),
      Generate.toLayer(({ input, instructions, schema }) =>
        requested((application) =>
          application.generate({
            input,
            ...(instructions !== undefined && { instructions }),
            schema: schema as GenerationSchema,
          }),
        ),
      ),
      FetchFromConnection.toLayer(({ connection, path }) =>
        requested((application) => application.fetchConnection(connection, path)),
      ),
      ReadFile.toLayer(({ binding }) =>
        requested((application) => application.readFile(binding)),
      ),
      SaveFile.toLayer(({ binding, revision, text }) =>
        requested((application) => application.saveFile(binding, { revision, text })),
      ),
    ),
    Scope.makeUnsafe(),
  ),
);

/** Provide Leaf's services for the widget `element` to an effect, as
 *  `effect.pipe(leafServices(element))`. The 12 element-independent services share one
 *  module-level context, and only the 6 element-bound services are provided per mount. */
export const leafServices =
  (element: Element) =>
  <A, E>(effect: Effect.Effect<A, E, LeafServices>): Effect.Effect<A, E> =>
    effect.pipe(
      Effect.provide(staticServices),
      Effect.provideService(RecordAction, (args) =>
        delivered(() => sendGesture(element, "lf-action", stripUndefined(args))),
      ),
      Effect.provideService(SendDraft, ({ draft, ...action }) =>
        Effect.promise(async () => {
          const words = mounted()?.draft(draft);
          if (!words) return "unrecorded" as const;
          const sent = await words.send(
            () => true,
            (attempt) =>
              sendGesture(element, "lf-action", stripUndefined({ ...action, attempt })),
          );
          if (sent) return "admitted" as const;
          return words.read() ? ("refused" as const) : ("unrecorded" as const);
        }),
      ),
      Effect.provideService(TakeBack, (args) =>
        delivered(() => sendGesture(element, "lf-undo", stripUndefined(args))),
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
      Effect.provideService(KeepInTab, ({ name, value }) =>
        Effect.sync(() => {
          const key = widgetKey(element, name);
          if (key !== null) tabStore.set(key, value);
        }),
      ),
      Effect.provideService(ShowHeld, () =>
        Effect.sync(() => {
          mounted()?.showHeldReadings(element);
        }),
      ),
    );

const stripUndefined = (args: object) =>
  Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
