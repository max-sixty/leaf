/* Leaf's widget Command services (`Command.Service`) and their internal host layer
   (`leafServicesLayer`). Package authors import the service classes from the public
   entry point `/runtime/leaf.js` and issue Commands (`$.run(X.make(args))`),
   while `WidgetHost` (`host/widget-host.ts`) provides `leafServicesLayer` to each mounted
   widget, from the widget's identity: a service that acts on what the widget drew finds
   it in the widget's own drawing (readings/references.js, `drawnWidget`), so a widget in
   a message drawn twice acts on its own copy. The seat also provides the services of
   the parts Leaf draws in a widget's view, which packages never name: a press of its
   `ThreadMark` (`PressMark`). Stories substitute fake implementations (`X.toLayer(fn)`)
   without constructing the host layer themselves.

   Each service runs in the task of the input that asked. */
import {
  AtomRegistry,
  Command,
  type Context,
  Effect,
  HttpClientError,
  Layer,
  Option,
  Schema,
  Semaphore,
} from "/vendor/effect-ui.js";
import { CommandDispatch, PageNavigation } from "../records/app-services.js";
import { ThreadActions } from "../records/thread/actions.js";
import { fileRequestError } from "./file-api.js";
import { Notifications } from "../transport/notifications.js";
import {
  type JsonEndpoint,
  type JsonRequestOptions,
  RequestError,
  ServerClient,
} from "../transport/server-client.js";
import { elementNamed } from "../readings/anchor-resolution.js";
import { drawingOf } from "../readings/references.js";
import { invokeWidget } from "../readings/widget-reveals.js";
import { readAtom } from "../base/state-atom.js";
import { keyLocation } from "../dom/keyboard/key-location.js";
import { sayKeys } from "../dom/keyboard/shown-keys.js";
import { sendDraft } from "../records/draft-delivery.js";
import { actionAttempt, loadDraft, widgetDraft } from "../records/drafts.js";
import { unitOf } from "../state/registry-contract.js";
import { datumAnchorFor } from "../records/thread/surfaces.js";
import { DocumentConfig, serverReachable } from "../state/context.js";
import { registry } from "../state/registry.js";
import { scopeNaming, type WidgetIdentity } from "../state/widget-output.js";
import type { Wrote } from "../records/pending/dispatch.js";
import type {
  ApiContracts,
  ServedFileSnapshot,
  ServedFoundPage,
} from "../../types/contract.js";
import { exceptionError } from "../shared/exception.js";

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

const silentByDefault = <Self, S, Args extends ReadonlyArray<any>, A, R>(
  service: S &
    (new (_: never) => Self) & {
      make(...args: Args): Command.Issued<A, R, A, "Effect">;
    },
) => {
  const issue = service.make;
  const rest: Omit<S, "make"> & (new (_: never) => Self) = service;
  return Object.assign(rest, {
    make: (...args: Args) => issue(...args).pipe(Command.asNoop),
    /** Issue the Command and receive its `"admitted" | "refused" | "unrecorded"` outcome,
     *  which `make` drops. */
    withAdmission: issue,
  });
};

/** Record an action of the widget's `verb`. `attempt` names the generation of the verb's
 *  draft (`Draft` in `/runtime/leaf.js`, or `WidgetField`'s `RequestedSend`) whose words
 *  the action records: Leaf sends it as that generation while the draft still holds it,
 *  and otherwise sends nothing, so words written since stay unsent. The box reads empty
 *  while it is on its way, a refusal gives the words back, the log taking it settles the
 *  draft in every tab, and taking the action back gives back the words its verb
 *  declares, or where it declares none, the draft's, in the tab that sent them. An
 *  action without an attempt gives back those it leaves out of the user's answer. */
export class RecordAction extends silentByDefault(
  Command.Service<RecordAction>()("leaf/RecordAction", {
    args: {
      verb: Schema.String,
      detail: Schema.Record(Schema.String, Schema.Unknown),
      summary: Schema.optional(Schema.String),
      attempt: Schema.optional(Schema.String),
    },
    success: Delivery,
  }),
) {}

/** Take back the widget's latest standing action of `verb` (or its `unit`). */
export class UndoAction extends silentByDefault(
  Command.Service<UndoAction>()("leaf/UndoAction", {
    args: { verb: Schema.String, unit: Schema.optional(Schema.String) },
    success: Delivery,
  }),
) {}

/** Where `Navigate` takes the user: one of these, told apart by its own field. */
const Destination = Schema.Union([
  Schema.Struct({ work: Schema.String }),
  Schema.Struct({ nextQuestionIn: Schema.String }),
  Schema.Struct({
    item: Schema.String,
    reference: Schema.String,
    success: Schema.String,
    missing: Schema.String,
    focus: Schema.optional(Schema.Boolean),
  }),
]);

export class Navigate extends Command.Service<Navigate>()("leaf/Navigate", {
  args: { to: Destination },
}) {}

/** Ask the widget whose id is `to` to change what it holds, as a button whose
 *  `commandfor` names it does: it receives `{ _tag: "Invoke", command, value, label }`
 *  through `Leaf`. `label` says what the user did, such as the words of a drop, and
 *  names the change in Undo where the widget records one. */
export class Invoke extends Command.Service<Invoke>()("leaf/Invoke", {
  args: {
    to: Schema.String,
    command: Schema.String,
    value: Schema.String,
    label: Schema.optional(Schema.String),
  },
}) {}

/** Say `words` in the page's live region. With `keys`, the keys that act where the user
 *  is follow them, as a mode the user enters says how to work in it. With `shown`, the
 *  words are news the user didn't make, such as a page Fleet lists changing, which the
 *  floating panel's notice seat shows too once the user isn't busy in a surface
 *  (transport/notifications.ts, `notice`). */
export class Announce extends Command.Service<Announce>()("leaf/Announce", {
  args: {
    words: Schema.String,
    keys: Schema.optional(Schema.Boolean),
    shown: Schema.optional(Schema.Boolean),
  },
}) {}

/** Command service opening a thread, optionally at `"reply"` or at a specific
 *  `message` turn. */
export class OpenThread extends Command.Service<OpenThread>()("leaf/OpenThread", {
  args: {
    thread: Schema.String,
    part: Schema.optional(Schema.Literals(["thread", "reply"])),
    message: Schema.optional(Schema.String),
  },
}) {}

/** Element-bound Command service opening Leaf's comment box on this widget, or on the
 *  row or the part of its picture that `item` names. */
export class ComposeThread extends Command.Service<ComposeThread>()(
  "leaf/ComposeThread",
  { args: { item: Schema.optional(Schema.String) } },
) {}

/** A press of the widget's `ThreadMark` (annotations/thread-widgets.js): it toggles the
 *  thread card or resumes the put-away draft the mark owns, and where neither stands,
 *  opens the comment box on the widget, as `ComposeThread` does. Leaf's own mark issues
 *  it, so packages never name it. */
export class PressMark extends Command.Service<PressMark>()("leaf/PressMark", {}) {}

const ThreadActionPayload = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("start"),
    text: Schema.String,
    anchor: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    item: Schema.optional(Schema.String),
    attempt: Schema.optional(Schema.String),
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

/** Act on the page's threads. The `attempt` of a `start` names the generation of one of
 *  the widget's drafts whose words the comment carries, which Leaf sends as
 *  `RecordAction` does: the box empties, a refusal or an undo gives the words back, and
 *  a draft that no longer holds that generation sends nothing. */
export class ThreadAction extends silentByDefault(
  Command.Service<ThreadAction>()("leaf/ThreadAction", {
    args: { action: ThreadActionPayload },
    success: Delivery,
  }),
) {}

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

/** Answer a question that another live page lists with an `offer` (`LivePages`), as a
 *  press there does: that page records it, its agent hears of it, and Undo there takes it
 *  back. `question` is the question's id, `choice` the id of one of the offer's choices, or
 *  null to take the answer back, and `reading` the offer's own. Answers go out one at a
 *  time, in the order pressed. The Command fails with words to show where that page
 *  refused, as it does once the question or its choices read otherwise. */
export class AnswerQuestion extends Command.Service<AnswerQuestion>()(
  "leaf/AnswerQuestion",
  {
    args: {
      page: Schema.String,
      question: Schema.String,
      choice: Schema.NullOr(Schema.String),
      reading: Schema.String,
    },
    error: Failure,
  },
) {}

/** Find pages of this machine, ended ones too, by any words they hold or ever held: their
 *  titles, text and threads. Each comes with the passage that matches best, whose text
 *  has U+0001 before and U+0002 after each matching word. */
export type FoundPage = ServedFoundPage;
export class FindPages extends Command.Service<FindPages>()("leaf/FindPages", {
  args: { query: Schema.String },
  success: Schema.declare((value): value is readonly FoundPage[] =>
    Array.isArray(value),
  ),
  error: Failure,
}) {}

/** Serve a page `FindPages` found that `LivePages` doesn't list, and get its address. It
 *  is served until the next one is opened. */
export class OpenFoundPage extends Command.Service<OpenFoundPage>()(
  "leaf/OpenFoundPage",
  { args: { page: Schema.String }, success: Schema.String, error: Failure },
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
  | UndoAction
  | Invoke
  | Navigate
  | Announce
  | OpenThread
  | ComposeThread
  | ThreadAction
  | Generate
  | FetchFromConnection
  | AnswerQuestion
  | FindPages
  | OpenFoundPage
  | ReadFile
  | SaveFile;

/** Where a thread a widget starts stands (`events.md`, "Anchors"). */
type ThreadActionsShape = Context.Service.Shape<typeof ThreadActions>;
type DispatchShape = Context.Service.Shape<typeof CommandDispatch>;
type Anchor = NonNullable<Parameters<ThreadActionsShape["startThread"]>[1]["anchor"]>;

/** Send what `sent` sends, and wait for what became of it: Leaf's answer is a promise
 *  of the admitted event, of null where the server refused it, or of nothing where the
 *  user took it back first, and none where Leaf sent nothing. */
const delivered = (sent: () => Promise<unknown> | null | undefined) =>
  Effect.promise(async (): Promise<typeof Delivery.Type> => {
    const event = await (sent() ?? undefined);
    return event ? "admitted" : event === null ? "refused" : "unrecorded";
  });

/** Open a thread, at its reply box or one of its messages where asked, for a widget or
 *  for the chrome (annotations/comment-notes.js). */
export const openThreadLayer = OpenThread.toLayer(
  Effect.gen(function* () {
    const threads = yield* ThreadActions;
    return ({ thread, part, message }) =>
      Effect.sync(() => {
        void threads.threadActions.open(
          thread,
          message !== undefined ? { message } : { part: part ?? "thread" },
        );
      });
  }),
);

/** Why a host request could not be made or found no bound file. */
class HostRequestError extends Schema.TaggedError<
  HostRequestError,
  { readonly brand: unique symbol }
>()("HostRequestError", { message: Schema.String }) {}

const decodeStaleFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ current: BoundFile })),
);

const clientError = (error: unknown) =>
  exceptionError(
    HttpClientError.isHttpClientError(error) ? (error.cause ?? error) : error,
  );

/** The page sends answers in the order pressed. The layers below are built for each
 *  widget, so its one queue stands outside them. */
const answerTurn = Semaphore.makeUnsafe(1);

const hostRequestLayers = Layer.unwrap(
  Effect.map(ServerClient, (client) => {
    const liveRequest = <K extends JsonEndpoint>(
      endpoint: K,
      options: JsonRequestOptions<K>,
      offlineMessage: string,
      onError: (error: unknown) => Error = clientError,
    ): Effect.Effect<ApiContracts[K]["response"], Error> =>
      Effect.suspend(() =>
        serverReachable(readAtom)
          ? client.requestJson(endpoint, options).pipe(Effect.mapError(onError))
          : Effect.fail(new HostRequestError({ message: offlineMessage })),
      );
    return Layer.mergeAll(
      // One generation against the host's model, independent of page state and data. The
      // server owns credentials and request validation; a failed request is never retried
      // here, since it may already have incurred a charge.
      Generate.toLayer(({ input, instructions, schema }) =>
        liveRequest(
          "POST /api/llm",
          {
            body: {
              input,
              ...(instructions !== undefined && { instructions }),
              schema,
            },
            what: "LLM generation",
          },
          "LLM generation is available in live pages.",
        ),
      ),
      // A page names an explicit host grant; credentials and HTTP policy stay there.
      // Fetching neither changes page state nor retries a failed request.
      FetchFromConnection.toLayer(({ connection, path }) =>
        liveRequest(
          "POST /api/connections/:name",
          {
            params: { name: connection },
            body: { path },
            what: "HTTP connection",
          },
          "HTTP connections are available in live pages.",
        ),
      ),
      AnswerQuestion.toLayer(({ page, ...answer }) =>
        liveRequest(
          "POST /api/pages/:key/answer",
          {
            params: { key: page },
            body: answer,
            what: "answer",
          },
          "Another page can be answered from a live page.",
          (error) =>
            error instanceof RequestError && error.said !== undefined
              ? error
              : new HostRequestError({ message: "Leaf’s server did not answer" }),
        ).pipe(answerTurn.withPermits(1), Effect.asVoid),
      ),
      FindPages.toLayer(({ query }) =>
        liveRequest(
          "POST /api/find",
          { body: { query }, what: "search" },
          "Pages can be searched from a live page.",
        ).pipe(Effect.map(({ pages }) => pages)),
      ),
      OpenFoundPage.toLayer(({ page }) =>
        liveRequest(
          "POST /api/pages/:key/open",
          { params: { key: page }, what: "page" },
          "Another page can be opened from a live page.",
        ).pipe(Effect.map(({ url }) => url)),
      ),
      // The server answers a binding the page lacks as no file, keeping the console clean
      // for a designed state; the editor still shows it as unavailable.
      ReadFile.toLayer(({ binding }) =>
        liveRequest(
          "GET /api/files/:name",
          {
            params: { name: binding },
            init: { cache: "no-store" },
            what: "file",
          },
          "File editing is available in live pages.",
          fileRequestError,
        ).pipe(
          Effect.filterOrFail(
            (file): file is ServedFileSnapshot => file !== null,
            () =>
              new HostRequestError({
                message: `No file is bound as '${binding}'. Run \`leaf file bind\` to choose one.`,
              }),
          ),
        ),
      ),
      // Resolves the saved file, or a refusal in the server's own words, which wrote
      // nothing, with the newer file where the file had moved on from `revision`. It fails
      // where the page can't write, and where no such answer came, when the save may have
      // reached the file. A server fault (5xx) is no such answer: the server may have
      // written the file and then failed, as a host that keeps the page elsewhere does when
      // its store refuses the commit.
      SaveFile.toLayer(({ binding, revision, text }) =>
        liveRequest(
          "POST /api/files/:name",
          {
            params: { name: binding },
            body: { revision, text },
            init: { cache: "no-store" },
            what: "file",
          },
          "File editing is available in live pages.",
          fileRequestError,
        ).pipe(
          // `fileRequestError` passes on a `RequestError` only where the server said why.
          Effect.catchIf(
            (error): error is RequestError =>
              error instanceof RequestError && error.status < 500,
            (error) =>
              Effect.succeed({
                refused: error.message,
                current: Option.getOrNull(decodeStaleFile(error.body))?.current ?? null,
              }),
          ),
        ),
      ),
    );
  }),
);

// Shared command services that depend on no host element.
const sharedServicesLayer = Layer.mergeAll(
  Announce.toLayer(
    Effect.gen(function* () {
      const notifications = yield* Notifications;
      return ({ words, keys, shown }) =>
        Effect.sync(() => {
          if (shown) {
            notifications.notice(words, { background: true });
            return;
          }
          notifications.announce(
            keys
              ? // Read as the words are said, once the draw that answered the user has
                // stated the keys of the scopes they stand on.
                (get) =>
                  [
                    words,
                    sayKeys(get, ({ scope }) => get(keyLocation).on.includes(scope)),
                  ]
                    .filter(Boolean)
                    .join(" — ")
              : words,
          );
        });
    }),
  ),
  openThreadLayer,
  hostRequestLayers,
);

/** Build a `Layer` providing Leaf's services for the widget `identity` names, and the
 *  press of the mark Leaf draws in it (`PressMark`). A service that acts on what the
 *  widget drew finds it from the identity, in the widget's own drawing
 *  (readings/references.js, `drawnWidget`). */
export const leafServicesLayer = (
  identity: WidgetIdentity,
): Layer.Layer<
  LeafServices | PressMark,
  never,
  | AtomRegistry.AtomRegistry
  | DocumentConfig
  | Notifications
  | ThreadActions
  | CommandDispatch
  | PageNavigation
  | ServerClient
> =>
  Layer.mergeAll(
    sharedServicesLayer,
    ComposeThread.toLayer(
      Effect.gen(function* () {
        const threads = yield* ThreadActions;
        return ({ item }) =>
          Effect.sync(() => {
            threads.composeThread(identity, item);
          });
      }),
    ),
    PressMark.toLayer(
      Effect.gen(function* () {
        const threads = yield* ThreadActions;
        return () =>
          Effect.sync(() => {
            if (!threads.pressMark(identity.id)) threads.composeThread(identity);
          });
      }),
    ),
    ThreadAction.toLayer(
      Effect.gen(function* () {
        const config = yield* DocumentConfig;
        const threads = yield* ThreadActions;
        return ({ action }) =>
          delivered(() => {
            if (config.offlineInteractive) return null;
            switch (action.kind) {
              case "start": {
                let anchor = action.anchor as Anchor | undefined;
                if (!anchor && action.item !== undefined) {
                  const resolved = datumAnchorFor(identity, action.item);
                  if (!resolved) return null;
                  anchor = resolved;
                }
                return threads.startThread(identity, {
                  text: action.text,
                  ...(anchor && { anchor }),
                  ...(action.attempt && { attempt: action.attempt }),
                });
              }
              case "reply":
                return threads.threadActions.reply(
                  action.thread,
                  action.text,
                  action.attempt ? { attempt: action.attempt } : {},
                );
              case "edit":
                return threads.threadActions.edit(
                  action.thread,
                  action.message,
                  action.text,
                  {
                    base: action.base,
                    ...(action.attempt && { attempt: action.attempt }),
                  },
                );
              case "resolve":
                return threads.threadActions.setResolved(
                  action.thread,
                  action.resolved,
                );
              case "react":
                return threads.threadActions.setReaction(
                  action.thread,
                  action.message,
                  action.emoji,
                  action.on,
                );
            }
          });
      }),
    ),
    RecordAction.toLayer(
      Effect.gen(function* () {
        const commandDispatch = yield* CommandDispatch;
        return (action) => {
          const dispatch = (sent?: { attempt: string | undefined; wrote: Wrote }) => {
            if (!identity.id) return null;
            return commandDispatch.recordWidgetAction(
              identity,
              stripUndefined({ ...action, ...sent }) as Parameters<
                DispatchShape["recordWidgetAction"]
              >[1],
            );
          };
          const { attempt } = action;
          if (attempt === undefined) return delivered(() => dispatch());
          return delivered(() => {
            if (!identity.id) return null;
            const verb = registry[identity.tag]?.verbs?.[action.verb];
            // Words that begin a new unit, as a launch's do, were written before it had a
            // name, so they stand in the verb's own draft.
            const own = widgetDraft(identity.id, action.verb);
            const holding = (draft: string, generation = attempt) =>
              loadDraft(draft)?.attempt === generation;
            const ctx = holding(own)
              ? own
              : widgetDraft(identity.id, action.verb, unitOf(verb, action.detail));
            const sent = holding(ctx) ? actionAttempt(ctx) : attempt;
            const send = () => {
              const { text = "", payload } = loadDraft(ctx) ?? {};
              // As JSON, which the tab keeps it as (`state/storage.js`).
              const kept = payload && (JSON.parse(JSON.stringify(payload)) as object);
              const wrote = { ctx, text, ...(kept && { payload: kept }) };
              return dispatch({ attempt: sent, wrote });
            };
            // Sent only while the draft still holds the generation. Words beside a record
            // are composed apart from the next ones, as a message's are (`sendDraft`).
            const holds = () => holding(ctx, sent);
            return sendDraft(ctx, holds, send, { apart: Boolean(verb?.words) });
          });
        };
      }),
    ),
    UndoAction.toLayer(
      Effect.gen(function* () {
        const commandDispatch = yield* CommandDispatch;
        return (args) =>
          delivered(() => {
            if (!identity.id) return null;
            return commandDispatch.takeBackWidgetAction(
              identity,
              stripUndefined(args) as Parameters<
                DispatchShape["takeBackWidgetAction"]
              >[1],
            );
          });
      }),
    ),
    Invoke.toLayer(
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        return ({ to, command, value, label = "" }) =>
          Effect.sync(() => {
            const scope = scopeNaming(registry.get, identity.scope, to);
            invokeWidget({ id: to, scope }, { command, value, label });
          });
      }),
    ),
    Navigate.toLayer(
      Effect.gen(function* () {
        const navigation = yield* PageNavigation;
        return ({ to }) =>
          Effect.sync(() => {
            if ("work" in to) void navigation.goTo(to.work, identity);
            else if ("nextQuestionIn" in to) {
              const drawing = drawingOf(identity.scope);
              const region =
                drawing && elementNamed(readAtom, to.nextQuestionIn, drawing);
              if (region) void navigation.nextWithin(region);
            } else
              void navigation.navigateToDatum(identity, to.reference, to.item, {
                focus: to.focus ?? false,
                success: to.success,
                missing: to.missing,
              });
          });
      }),
    ),
  );

const stripUndefined = (args: object) =>
  Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
