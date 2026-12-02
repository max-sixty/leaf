/* Leaf's widget Command services (`Command.Service`) and their internal host provider
   (`leafServices`). Package authors import the service classes from the public entry
   point `/runtime/effect-widget.js` and issue Commands (`$.run(X.make(args))`), while
   `defineWidget` (`effect-widget.js`) provides `leafServices(element)` to each mounted
   widget root so calls reach the Leaf hosting that element. Stories substitute fake
   implementations (`X.toLayer(fn)`) without constructing the host layer themselves.

   This module loads in any document (portable-api.js), so a portable widget draws on a
   page without Leaf: it imports statically only what portable-api.js re-exports, the
   library (`lib/`) and `host/mounted.js`, which imports nothing, and imports nothing
   dynamically. A service either speaks the widget protocol, which a page without Leaf
   hears nothing of, or calls what portable-api.js exports, or reads the application
   `mounted()` gives, as `mountApplication` sets it, and where that is null does
   nothing, or fails where it asks for an answer. Each runs in the task of the input
   that asked. */
import { Command, Effect, Layer, Schema, Scope } from "/vendor/effect-ui.js";
import { mounted, type MountedApplication } from "./mounted.js";
import { tabStore, widgetKey } from "../state/tab-store.js";
import { ANNOUNCE, sendGesture } from "../lib/widget-events.js";
import { exceptionError } from "../lib/exception.js";
import { strictRef } from "../lib/effect-helpers.js";
import { isElement } from "../lib/shadow-tree.js";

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

/** Where `Navigate` takes the user: one of these, told apart by its own field. */
const Destination = Schema.Union([
  Schema.Struct({ obligation: Schema.String }),
  Schema.Struct({ nextOnMeIn: strictRef(isElement) }),
  Schema.Struct({
    datum: Schema.String,
    reference: Schema.String,
    success: Schema.String,
    missing: Schema.String,
    focus: Schema.optional(Schema.Boolean),
  }),
]);

export class Navigate extends Command.Service<Navigate>()("leaf/Navigate", {
  args: { to: Destination },
}) {}

export class Announce extends Command.Service<Announce>()("leaf/Announce", {
  args: { words: Schema.String },
}) {}

export class KeepInTab extends Command.Service<KeepInTab>()("leaf/KeepInTab", {
  args: { name: Schema.String, value: Schema.NullOr(Schema.String) },
}) {}

export class OpenThread extends Command.Service<OpenThread>()("leaf/OpenThread", {
  args: {
    thread: Schema.String,
    part: Schema.optional(Schema.Literals(["thread", "reply"])),
    message: Schema.optional(Schema.String),
  },
}) {}

export class ComposeThread extends Command.Service<ComposeThread>()(
  "leaf/ComposeThread",
  { args: { datum: Schema.optional(Schema.String) } },
) {}

const ThreadActionPayload = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("start"),
    text: Schema.String,
    anchor: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    datum: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("reply"),
    thread: Schema.String,
    text: Schema.String,
    attempt: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("edit"),
    thread: Schema.String,
    message: Schema.String,
    text: Schema.String,
    base: Schema.String,
    attempt: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("resolve"),
    thread: Schema.String,
    resolved: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("react"),
    thread: Schema.String,
    message: Schema.String,
    emoji: Schema.String,
    on: Schema.Boolean,
  }),
]);

export class ThreadAction extends Command.Service<ThreadAction>()("leaf/ThreadAction", {
  args: { action: ThreadActionPayload },
  success: Delivery,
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

/** Every service a widget may ask of Leaf. */
export type LeafServices =
  | RecordAction
  | SendDraft
  | TakeBack
  | Navigate
  | Announce
  | KeepInTab
  | OpenThread
  | ComposeThread
  | ThreadAction
  | StartThread
  | ReplyInThread
  | ResolveThread
  | ReactToMessage
  | ShowHeld
  | Generate
  | FetchFromConnection
  | ReadFile
  | SaveFile;

/** Where a thread a widget starts stands (`events.md`, "Anchors"). */
type Anchor = NonNullable<Parameters<MountedApplication["startThread"]>[0]["anchor"]>;
/** The JSON Schema a generation's response matches. */
type GenerationSchema = Parameters<MountedApplication["generate"]>[0]["schema"];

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

// Built once for the services that depend on no element; `leafServices(element)`
// merges this shared context and adds only the element-bound services per mount.
const staticServices = Effect.runSync(
  Layer.buildWithScope(
    Layer.mergeAll(
      Announce.toLayer(({ words }) =>
        Effect.sync(() => {
          window.dispatchEvent(new CustomEvent(ANNOUNCE, { detail: words }));
        }),
      ),
      OpenThread.toLayer(({ thread, part, message }) =>
        Effect.sync(() => {
          void mounted()?.openThread(
            thread,
            message !== undefined ? { message } : { part: part ?? "thread" },
          );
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
 *  `effect.pipe(leafServices(element))`. The element-independent services share one
 *  module-level context, and only the element-bound services are provided per mount. */
export const leafServices =
  (element: Element) =>
  <A, E>(effect: Effect.Effect<A, E, LeafServices>): Effect.Effect<A, E> =>
    effect.pipe(
      Effect.provide(staticServices),
      Effect.provideService(ComposeThread, ({ datum }) =>
        Effect.sync(() => {
          mounted()?.composeThread(element, datum);
        }),
      ),
      Effect.provideService(ThreadAction, ({ action }) =>
        delivered(() => {
          const application = mounted();
          if (!application || application.offlineInteractive) return null;
          switch (action.kind) {
            case "start": {
              let anchor = action.anchor as Anchor | undefined;
              if (!anchor && action.datum !== undefined) {
                const resolved = application.datumAnchorFor(element, action.datum);
                if (!resolved) return null;
                anchor = resolved;
              }
              return application.startThread({
                text: action.text,
                ...(anchor && { anchor }),
              })?.delivery;
            }
            case "reply":
              return application.threadActions.reply(
                action.thread,
                action.text,
                action.attempt ? { attempt: action.attempt } : {},
              );
            case "edit":
              return application.threadActions.edit(
                action.thread,
                action.message,
                action.text,
                {
                  base: action.base,
                  ...(action.attempt && { attempt: action.attempt }),
                },
              );
            case "resolve":
              return application.threadActions.setResolved(
                action.thread,
                action.resolved,
              );
            case "react":
              return application.threadActions.setReaction(
                action.thread,
                action.message,
                action.emoji,
                action.on,
              );
          }
        }),
      ),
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
      Effect.provideService(Navigate, ({ to }) =>
        Effect.sync(() => {
          const application = mounted();
          if (!application) return;
          if ("obligation" in to) void application.openObligation(to.obligation);
          else if ("nextOnMeIn" in to)
            void application.nextObligation({ within: to.nextOnMeIn });
          else
            application.navigateToDatum(element, to.reference, to.datum, {
              focus: to.focus ?? false,
              success: to.success,
              missing: to.missing,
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
