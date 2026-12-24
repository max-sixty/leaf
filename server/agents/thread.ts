/**
 * Agent thread operations: open, reply, answer by ref, progress line,
 * fail answer, edit/rename, summarize, resolve, and reopen
 * (`src/leaf/agents/thread.py`).
 */
import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Schema,
} from "effect";
import type { FileLockError, LockTimeoutError } from "../platform/file-lock";
import { RefusedError, type SourceFinding } from "../platform/refusals";
import type { EventRecord } from "../records/events";
import { canonicalPath, EVENTS_FILE } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { sha256Hex } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery, DeliveryRefusedError } from "./delivery";
import { Harnesses } from "./harnesses/index";
import {
  answerRef,
  collapseWhitespace,
  EventWriterPort,
  formatAnswerCommand,
  newEventId,
  PageStatePort,
  type PageTransactionContext,
  type PageUnreadableError,
  parseAnswerRef,
  ServerControlPort,
} from "./ports";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { fallbackTitle, titleEvent } from "./thread-titles";

const REFS_HINT = "; `leaf page state <page>` lists the one for each answer you owe";

export class OwedAnswerError extends Schema.TaggedError<
  OwedAnswerError,
  { readonly brand: unique symbol }
>()("OwedAnswerError", {
  thread: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

type VoiceIdentity = Readonly<{
  readonly agent: string;
  readonly session?: string;
}>;

interface ReplyAddress {
  readonly parent?: string | undefined;
  readonly responds?: string | undefined;
  readonly ref?: string | undefined;
}

interface ReplyOptions {
  readonly text?: string | undefined;
  readonly emoji?: string | undefined;
  readonly noReply?: boolean | undefined;
  readonly done?: boolean | undefined;
  readonly ephemeral?: boolean | undefined;
  readonly question?: boolean | ReadonlyArray<string> | undefined;
  readonly task?: Readonly<Record<string, unknown>> | undefined;
  readonly running?: string | undefined;
  readonly parentTask?: string | undefined;
  readonly resolve?: boolean | undefined;
  readonly quote?: string | undefined;
  readonly element?: string | undefined;
  readonly part?: string | undefined;
  readonly detach?: boolean | undefined;
  readonly attempt?: string | undefined;
  readonly identity?: VoiceIdentity | undefined;
}

/** Whether `event` is a successful non-ephemeral agent answer (`events.is_answer`). */
export const isAnswerEvent = (event: EventRecord): boolean =>
  event.kind === "reply" &&
  event.author === "agent" &&
  typeof event["responds"] === "string" &&
  !event["failure"] &&
  !event["ephemeral"];

/** Successful agent answers to `responds` in log order, with edits applied. */
export const successfulReplies = (
  events: ReadonlyArray<EventRecord>,
  responds: string,
): ReadonlyArray<EventRecord> => {
  const editedText = new Map<string, string>();
  for (const ev of events) {
    if (
      ev.kind === "edit" &&
      typeof ev["message"] === "string" &&
      typeof ev["text"] === "string"
    ) {
      editedText.set(ev["message"], ev["text"]);
    }
  }
  const out: Array<EventRecord> = [];
  for (const ev of events) {
    if (isAnswerEvent(ev) && ev["responds"] === responds) {
      const updated = editedText.get(ev.id);
      out.push(updated !== undefined ? { ...ev, text: updated } : ev);
    }
  }
  return out;
};

/**
 * Questions asked by messages in `threadId`, mapped to whether each was asked
 * in words (`true`) rather than by a widget (`false`).
 */
export const threadQuestions = (
  events: ReadonlyArray<EventRecord>,
  threadId: string,
): ReadonlyMap<string, boolean> => {
  const threadOf = new Map<string, string>();
  const asked = new Map<string, boolean>();
  for (const ev of events) {
    if (ev.kind === "comment") {
      threadOf.set(ev.id, ev.id);
    } else if (ev.kind === "reply" && typeof ev["parent"] === "string") {
      threadOf.set(ev.id, threadOf.get(ev["parent"]) ?? ev["parent"]);
    }
    const tid = threadOf.get(ev.id);
    if (tid !== threadId) continue;
    if (ev["question"] === true) {
      asked.set(`message:${ev.id}`, true);
    } else if (Array.isArray(ev["question"])) {
      for (const q of ev["question"]) {
        if (typeof q === "string") asked.set(q, true);
      }
    } else if (
      typeof ev["text"] === "string" &&
      /<lf-(?:options|form|confirm)\b/i.test(ev["text"])
    ) {
      asked.set(`message:${ev.id}`, false);
    }
  }
  return asked;
};

type ThreadError =
  | RefusedError
  | DeliveryRefusedError
  | OwedAnswerError
  | PageUnreadableError
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

export interface ThreadService {
  readonly openThread: (
    txn: PageTransactionContext,
    body: string,
    options?: {
      readonly quote?: string | undefined;
      readonly element?: string | undefined;
      readonly part?: string | undefined;
      readonly title?: string | undefined;
      readonly question?: boolean | undefined;
      readonly parentTask?: string | undefined;
      readonly identity?: VoiceIdentity | undefined;
    },
  ) => Effect.Effect<
    readonly [EventRecord, ReadonlyArray<SourceFinding>],
    RefusedError | PlatformError.PlatformError
  >;
  readonly cmdComment: (
    pageDir: string,
    body: string,
    options?: {
      readonly quote?: string | undefined;
      readonly element?: string | undefined;
      readonly part?: string | undefined;
      readonly title?: string | undefined;
      readonly question?: boolean | undefined;
      readonly parentTask?: string | undefined;
    },
  ) => Effect.Effect<EventRecord, ThreadError>;
  readonly askAgain: (
    txn: PageTransactionContext,
    question: string,
    body: string,
    identity: VoiceIdentity,
  ) => Effect.Effect<EventRecord | null, ThreadError>;
  readonly postReply: (
    pageDir: string,
    address: ReplyAddress,
    options?: ReplyOptions,
  ) => Effect.Effect<EventRecord, ThreadError>;
  readonly postAnswer: (
    reference: string,
    options?: ReplyOptions,
  ) => Effect.Effect<EventRecord, ThreadError>;
  readonly postLine: (
    pageDir: string,
    threadId: string,
    text: string,
    options: {
      readonly session: string;
      readonly fence: (txn: PageTransactionContext) => Effect.Effect<boolean>;
    },
  ) => Effect.Effect<EventRecord | null, ThreadError>;
  readonly failAnswer: (
    pageDir: string,
    responds: string,
    failure: string,
    text: string,
    options: {
      readonly attempt: string;
      readonly identity?: VoiceIdentity | undefined;
      readonly fence?: ((txn: PageTransactionContext) => Effect.Effect<boolean>) | undefined;
    },
  ) => Effect.Effect<EventRecord | null, ThreadError>;
  readonly cmdEdit: (
    pageDir: string,
    message: string,
    text: string | undefined,
    options?: { readonly title?: string | undefined },
  ) => Effect.Effect<ReadonlyArray<EventRecord>, ThreadError>;
  readonly cmdSummarize: (
    pageDir: string,
    fromMessage: string,
    throughMessage: string,
    text: string,
    options?: {
      readonly label?: string | undefined;
      readonly fence?: ((txn: PageTransactionContext) => Effect.Effect<boolean>) | undefined;
    },
  ) => Effect.Effect<EventRecord | null, ThreadError>;
  readonly cmdResolve: (
    pageDir: string,
    name: string,
  ) => Effect.Effect<EventRecord, ThreadError>;
  readonly cmdReopen: (
    pageDir: string,
    name: string,
  ) => Effect.Effect<EventRecord, ThreadError>;
}

const findAttempted = (
  events: ReadonlyArray<EventRecord>,
  attempt: string | undefined,
): EventRecord | undefined =>
  attempt === undefined ? undefined : events.find((e) => e["attempt"] === attempt);

export class Thread extends Context.Service<Thread, ThreadService>()(
  "leaf/server/agents/Thread",
) {
  static readonly layer: Layer.Layer<
    Thread,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | Sessions
    | Harnesses
    | Claims
    | EventWriterPort
    | PageStatePort
    | ServerControlPort
    | Presence
    | Delivery
  > = Layer.effect(
    Thread,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const eventWriter = yield* EventWriterPort;
      const pageState = yield* PageStatePort;
      const serverControl = yield* ServerControlPort;
      const presence = yield* Presence;
      const delivery = yield* Delivery;

      const withFsPath = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );

      const resolveThreadId = (
        txn: PageTransactionContext,
        name: string,
      ) =>
        Effect.gen(function* () {
          const work = yield* presence.readWork(txn.pageDir, txn.events);
          const subject = work.pageSubject(name);
          if (subject !== undefined && subject.kind === "thread") {
            return subject.id;
          }
          if (work.threads.has(name)) return name;
          return yield* new RefusedError({
            reason: `unknown thread or message ${JSON.stringify(name)} on ${txn.pageDir}`,
          });
        });

      const appendReplyLocked = Effect.fn("Thread.appendReplyLocked")(function* (
        txn: PageTransactionContext,
        eventFields: Readonly<Record<string, unknown>>,
        options?: {
          readonly question?: boolean | ReadonlyArray<string> | undefined;
          readonly follow?: ReadonlyArray<Readonly<Record<string, unknown>>> | undefined;
          readonly activate?: boolean | undefined;
        },
      ) {
        const work = yield* presence.readWork(txn.pageDir, txn.events);
        const parentId = typeof eventFields["parent"] === "string" ? eventFields["parent"] : "";
        const threadId = (work.memberships.get(parentId) ?? [])[0] ?? parentId;
        const thread = work.threads.get(threadId);

        const bodyText = typeof eventFields["text"] === "string" ? eventFields["text"] : undefined;
        let hasAskingWidget = false;
        if (bodyText !== undefined) {
          const checked = yield* pageState.checkMessageMarkup(
            txn.pageDir,
            "reply",
            bodyText,
            txn.events,
            { thread: threadId, ephemeral: eventFields["ephemeral"] === true },
          );
          hasAskingWidget = checked.hasAskingWidget;
        }

        const follow = options?.follow ?? [];
        if (hasAskingWidget && follow.some((e) => e["kind"] === "resolve")) {
          return yield* new RefusedError({
            reason: "cannot resolve a thread in a reply that asks an open question",
          });
        }

        const event: Record<string, unknown> = {
          kind: "reply",
          author: "agent",
          ...eventFields,
        };
        if (options?.question && !(hasAskingWidget && options.question === true)) {
          event["question"] = options.question;
        }
        const sessionId = typeof event["session"] === "string" ? event["session"] : undefined;
        const turn = yield* sessions.actingTurn(sessionId);
        if (turn !== null) event["turn"] = turn;

        if (
          thread !== undefined &&
          !event["ephemeral"] &&
          event["failure"] === undefined
        ) {
          if (
            thread.closed_by_user &&
            !hasAskingWidget &&
            event["question"] === undefined &&
            !event["no_reply"]
          ) {
            event["unannounced"] = true;
          }
          if (thread.title === null) {
            const fallback = fallbackTitle(thread);
            if (fallback !== null) event["title"] = fallback;
          }
        }

        if (options?.activate) {
          const activation = yield* pageState.activateSource(txn.pageDir, txn);
          if (activation.error !== null) {
            return yield* new RefusedError({ reason: activation.error });
          }
          if (activation.revision !== null) {
            event["revision"] = activation.revision;
          }
        }

        const written = yield* txn.appendAllAdmitted([event, ...follow]);
        return written[0]!;
      });

      const openThread: ThreadService["openThread"] = Effect.fn("Thread.openThread")(
        function* (txn, body, options) {
          const checked = yield* pageState.checkMessageMarkup(
            txn.pageDir,
            "comment",
            body,
            txn.events,
          );
          const activation = yield* pageState.activateSource(txn.pageDir, txn);
          const hasAnchor = Boolean(
            options?.quote || options?.element || options?.part,
          );
          if (hasAnchor && activation.error !== null) {
            return yield* new RefusedError({ reason: activation.error });
          }

          const event: Record<string, unknown> = {
            kind: "comment",
            author: "agent",
            ...(options?.identity ?? {}),
            ...(activation.revision !== null ? { revision: activation.revision } : {}),
            text: body,
          };

          let findings: ReadonlyArray<SourceFinding> = [];
          if (hasAnchor) {
            const captured = yield* pageState.captureAnchor(txn.pageDir, txn.events, {
              quote: options?.quote,
              element: options?.element,
              part: options?.part,
            });
            event["anchor"] = captured.anchor;
            findings = captured.findings;
          }

          if (options?.question && !checked.hasAskingWidget) {
            event["question"] = true;
          }
          if (options?.parentTask !== undefined) {
            event["parent_task"] = options.parentTask;
          }
          if (options?.title !== undefined) {
            event["title"] = collapseWhitespace(options.title);
          }

          const { record } = yield* txn.appendAdmitted(event);
          return [record, findings] as const;
        },
      );

      const cmdComment: ThreadService["cmdComment"] = Effect.fn("Thread.cmdComment")(
        function* (pageDir, body, options) {
          if (body.trim().length === 0) {
            return yield* new RefusedError({ reason: "comment text cannot be empty" });
          }
          yield* serverControl.messageCheck(pageDir, "comment", body);
          yield* serverControl.checkAhead(pageDir);
          const identity = yield* harnesses.messageIdentity;
          return yield* eventWriter.withTransaction(pageDir, (txn) =>
            openThread(txn, body, { ...options, identity }).pipe(
              Effect.map(([record]) => record),
            ),
          );
        },
      );

      const askAgain: ThreadService["askAgain"] = Effect.fn("Thread.askAgain")(
        function* (txn, question, body, identity) {
          const messageId = question.startsWith("message:")
            ? question.slice("message:".length)
            : question;
          const name = `message:${messageId}`;
          const threadId = yield* resolveThreadId(txn, messageId).pipe(
            Effect.catchTag("RefusedError", () => Effect.undefined),
          );
          if (threadId === undefined) return null;

          const asked = threadQuestions(txn.events, threadId);
          const inWords = asked.get(name);
          if (inWords === undefined) return null;

          const work = yield* presence.readWork(txn.pageDir, txn.events);
          const owed = work.replyOwed(threadId);
          if (owed !== undefined) {
            return yield* new OwedAnswerError({
              thread: threadId,
              reason: `thread ${threadId} owes an answer: ${formatAnswerCommand(owed, txn.pageDir)}`,
            });
          }

          const checked = yield* pageState.checkMessageMarkup(
            txn.pageDir,
            "reply",
            body,
            txn.events,
            { thread: threadId },
          );
          return yield* appendReplyLocked(
            txn,
            { ...identity, parent: messageId, text: body },
            { question: inWords && !checked.hasAskingWidget ? [name] : true },
          );
        },
      );

      const postReply: ThreadService["postReply"] = Effect.fn("Thread.postReply")(
        function* (pageDir, address, options) {
          const ephemeral = options?.ephemeral ?? false;
          const noReply = options?.noReply ?? false;
          const done = options?.done ?? false;

          let said: Readonly<Record<string, unknown>>;
          if (noReply) {
            said = { no_reply: true };
          } else if (options?.emoji !== undefined) {
            said = { emoji: options.emoji };
          } else if (options?.text !== undefined) {
            if (options.text.trim().length === 0) {
              return yield* new RefusedError({ reason: "reply text cannot be empty" });
            }
            yield* serverControl.messageCheck(pageDir, "reply", options.text);
            said = { text: options.text };
          } else {
            return yield* new RefusedError({
              reason: "reply requires text, --emoji, or --no-reply",
            });
          }

          const identity = options?.identity ?? (yield* harnesses.messageIdentity) ?? {};
          if (!ephemeral) {
            yield* serverControl.checkAhead(pageDir);
          }

          return yield* eventWriter.withTransaction(pageDir, (txn) =>
            Effect.gen(function* () {
              const holder = yield* claims.holder(txn.pageDir);
              const owner = holder?.claim.id ?? null;

              if (address.ref !== undefined) {
                const respondsId = address.responds ?? "";
                if (!txn.events.some((e) => e.id === respondsId)) {
                  return yield* new DeliveryRefusedError({
                    reason: `unknown answer reference ${JSON.stringify(address.ref)}${REFS_HINT}`,
                  });
                }
                if (address.ref !== answerRef(txn.pageDir, respondsId, owner)) {
                  return yield* new DeliveryRefusedError({
                    reason: `response page claim no longer matches its delivery${REFS_HINT}`,
                  });
                }
              }

              const repeated = findAttempted(txn.events, options?.attempt);
              if (repeated !== undefined) return repeated;

              const named = address.responds ?? address.parent ?? "";
              const threadId = yield* resolveThreadId(txn, named);
              const work = yield* presence.readWork(txn.pageDir, txn.events);
              const owed = work.replyOwed(threadId);
              const thread = work.threads.get(threadId);

              let responds: string | undefined;
              let inHand: string | undefined;

              if (address.responds !== undefined) {
                const userMessages = (thread?.messages ?? []).filter(
                  (m) => m.author === "user" && m["attention"] === true,
                );
                const newest = userMessages[userMessages.length - 1];
                if (newest === undefined || newest.id !== address.responds) {
                  const held =
                    owed !== undefined
                      ? `${formatAnswerCommand(owed, txn.pageDir)} answers the thread`
                      : `nothing in it is owed now, and \`leaf thread reply ${txn.pageDir} ${threadId}\` posts into it`;
                  return yield* new RefusedError({
                    reason: `${address.responds} is no longer the newest input in thread ${threadId}; ${held}`,
                  });
                }
                const alreadyAnswered = txn.events.some(
                  (e) => isAnswerEvent(e) && e["responds"] === address.responds,
                );
                if (!alreadyAnswered && !ephemeral) {
                  responds = address.responds;
                }
                if (ephemeral && work.answersByInput.has(address.responds)) {
                  inHand = address.responds;
                }
              } else if (done && owed !== undefined && !ephemeral) {
                return yield* new RefusedError({
                  reason: `thread ${threadId} still owes an answer: ${formatAnswerCommand(owed, txn.pageDir)}`,
                });
              }

              if (noReply && responds === undefined) {
                return yield* new RefusedError({
                  reason: `nothing is owed in thread ${threadId} for --no-reply`,
                });
              }

              const eventFields: Record<string, unknown> = {
                ...identity,
                parent: named,
                ...said,
              };
              if (responds !== undefined) eventFields["responds"] = responds;
              if (ephemeral) eventFields["ephemeral"] = true;
              if (inHand !== undefined) eventFields["start"] = { item: inHand };
              if (options?.task !== undefined) eventFields["task"] = options.task;
              if (options?.parentTask !== undefined) {
                eventFields["parent_task"] = options.parentTask;
              }
              if (options?.attempt !== undefined) eventFields["attempt"] = options.attempt;

              if (!ephemeral) {
                if (options?.quote || options?.element || options?.part) {
                  const captured = yield* pageState.captureAnchor(
                    txn.pageDir,
                    txn.events,
                    {
                      quote: options.quote,
                      element: options.element,
                      part: options.part,
                    },
                  );
                  eventFields["anchor"] = captured.anchor;
                } else if (options?.detach && thread?.anchor !== null) {
                  eventFields["anchor"] = null;
                }
              }

              const follow: Array<Readonly<Record<string, unknown>>> = [];
              if (options?.running !== undefined) {
                const replyId = newEventId(txn.events);
                eventFields["id"] = replyId;
                follow.push({
                  kind: "start",
                  author: "agent",
                  ...identity,
                  item: replyId,
                  text: collapseWhitespace(options.running),
                });
              }
              if (options?.resolve) {
                follow.push({
                  kind: "resolve",
                  author: "agent",
                  ...identity,
                  thread: threadId,
                });
              }

              return yield* appendReplyLocked(txn, eventFields, {
                question: options?.question,
                follow,
                activate: !ephemeral,
              });
            }),
          );
        },
      );

      const postAnswer: ThreadService["postAnswer"] = Effect.fn("Thread.postAnswer")(
        function* (reference, options) {
          const parsed = parseAnswerRef(reference);
          if (parsed === undefined) {
            return yield* new DeliveryRefusedError({
              reason: `unknown answer reference ${JSON.stringify(reference)}${REFS_HINT}`,
            });
          }
          const canonical = yield* withFsPath(canonicalPath(parsed.pageDir)).pipe(
            Effect.orElseSucceed(() => parsed.pageDir),
          );
          const hasLog = yield* fs
            .exists(pathService.join(canonical, EVENTS_FILE))
            .pipe(Effect.orElseSucceed(() => false));
          if (!hasLog) {
            return yield* new DeliveryRefusedError({
              reason: `unknown answer reference ${JSON.stringify(reference)}${REFS_HINT}`,
            });
          }

          let attempt = options?.attempt;
          if (!options?.ephemeral && attempt === undefined) {
            const digest = sha256Hex(
              JSON.stringify([reference, options?.text ?? null, options ?? {}]),
            );
            attempt = `leaf-response-${digest}`;
          }

          return yield* postReply(
            canonical,
            { responds: parsed.inputId, ref: reference },
            { ...options, attempt },
          );
        },
      );

      const postLine: ThreadService["postLine"] = Effect.fn("Thread.postLine")(
        function* (pageDir, threadId, text, options) {
          if (text.trim().length === 0) {
            return yield* new RefusedError({ reason: "line text cannot be empty" });
          }
          return yield* eventWriter.withTransaction(pageDir, (txn) =>
            Effect.gen(function* () {
              const current = yield* claims.read(txn.pageDir);
              if (
                current === null ||
                !(yield* claims.namesSession(current.claim, options.session))
              ) {
                return yield* new DeliveryRefusedError({
                  reason: `page is no longer claimed by session ${JSON.stringify(options.session)}`,
                });
              }
              const work = yield* presence.readWork(txn.pageDir, txn.events);
              const owed = work.replyOwed(threadId);
              if (owed === undefined || owed.kind !== "reply") return null;
              if (!(yield* options.fence(txn))) return null;
              return yield* appendReplyLocked(txn, {
                agent: current.claim.agent,
                session: current.claim.id,
                parent: owed.parent,
                text,
                ephemeral: true,
              });
            }),
          );
        },
      );

      const failAnswer: ThreadService["failAnswer"] = Effect.fn("Thread.failAnswer")(
        function* (pageDir, responds, failure, text, options) {
          return yield* eventWriter.withTransaction(pageDir, (txn) =>
            Effect.gen(function* () {
              const repeated = findAttempted(txn.events, options.attempt);
              if (repeated !== undefined) return repeated;
              const work = yield* presence.readWork(txn.pageDir, txn.events);
              const item = work.answersByInput.get(responds);
              if (item === undefined) return null;
              if (options.fence !== undefined && !(yield* options.fence(txn))) {
                return null;
              }
              if (item.answer.kind === "status") {
                const target = txn.events.find((e) => e.id === responds);
                if (target === undefined) return null;
                return yield* delivery.recordPickup(txn, [target], {
                  phase: "failed",
                  failure,
                });
              }
              return yield* appendReplyLocked(txn, {
                ...(options.identity ?? {}),
                parent: item.answer.parent,
                text,
                responds,
                attempt: options.attempt,
                failure,
              });
            }),
          );
        },
      );

      const cmdEdit: ThreadService["cmdEdit"] = Effect.fn("Thread.cmdEdit")(function* (
        pageDir,
        message,
        text,
        options,
      ) {
        const title =
          options?.title !== undefined ? collapseWhitespace(options.title) : undefined;
        if (text === undefined && title === undefined) {
          return yield* new RefusedError({
            reason: "edit requires message text or --title",
          });
        }
        if (text !== undefined) {
          if (text.trim().length === 0) {
            return yield* new RefusedError({ reason: "edit text cannot be empty" });
          }
          yield* serverControl.messageCheck(pageDir, "edit", text);
        }
        const identity = yield* harnesses.messageIdentity;

        return yield* eventWriter.withTransaction(pageDir, (txn) =>
          Effect.gen(function* () {
            const batch: Array<Readonly<Record<string, unknown>>> = [];
            if (text !== undefined) {
              const target = txn.events.find((e) => e.id === message);
              if (target === undefined) {
                return yield* new RefusedError({
                  reason: `unknown message ${JSON.stringify(message)}`,
                });
              }
              if (target.author !== "agent") {
                return yield* new RefusedError({
                  reason: `cannot edit non-agent message ${JSON.stringify(message)}`,
                });
              }
              yield* pageState.checkMessageMarkup(txn.pageDir, "edit", text, txn.events, {
                replacing: message,
              });
              batch.push({
                kind: "edit",
                author: "agent",
                ...(identity ?? {}),
                message,
                text,
              });
            }
            if (title !== undefined) {
              const threadId = yield* resolveThreadId(txn, message);
              batch.push(titleEvent(threadId, title, identity));
            }
            return yield* txn.appendAllAdmitted(batch);
          }),
        );
      });

      const cmdSummarize: ThreadService["cmdSummarize"] = Effect.fn(
        "Thread.cmdSummarize",
      )(function* (pageDir, fromMessage, throughMessage, text, options) {
        const identity = yield* harnesses.messageIdentity;
        return yield* eventWriter.withTransaction(pageDir, (txn) =>
          Effect.gen(function* () {
            if (options?.fence !== undefined && !(yield* options.fence(txn))) {
              return null;
            }
            const threadId = yield* resolveThreadId(txn, fromMessage);
            const { record } = yield* txn.appendAdmitted({
              kind: "summary",
              author: "agent",
              ...(identity ?? {}),
              thread: threadId,
              from: fromMessage,
              through: throughMessage,
              text,
              ...(options?.label !== undefined ? { label: options.label } : {}),
            });
            return record;
          }),
        );
      });

      const cmdResolve: ThreadService["cmdResolve"] = Effect.fn("Thread.cmdResolve")(
        function* (pageDir, name) {
          const identity = yield* harnesses.messageIdentity;
          return yield* eventWriter.withTransaction(pageDir, (txn) =>
            Effect.gen(function* () {
              const threadId = yield* resolveThreadId(txn, name);
              const { record } = yield* txn.appendAdmitted({
                kind: "resolve",
                author: "agent",
                ...(identity ?? {}),
                thread: threadId,
              });
              return record;
            }),
          );
        },
      );

      const cmdReopen: ThreadService["cmdReopen"] = Effect.fn("Thread.cmdReopen")(
        function* (pageDir, name) {
          const identity = yield* harnesses.messageIdentity;
          return yield* eventWriter.withTransaction(pageDir, (txn) =>
            Effect.gen(function* () {
              const threadId = yield* resolveThreadId(txn, name);
              const { record } = yield* txn.appendAdmitted({
                kind: "reopen",
                author: "agent",
                ...(identity ?? {}),
                thread: threadId,
              });
              return record;
            }),
          );
        },
      );

      return Thread.of({
        openThread,
        cmdComment,
        askAgain,
        postReply,
        postAnswer,
        postLine,
        failAnswer,
        cmdEdit,
        cmdSummarize,
        cmdResolve,
        cmdReopen,
      });
    }),
  );
}
