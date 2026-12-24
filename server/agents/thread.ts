/**
 * Agent thread operations: open, reply, answer by ref, progress line,
 * fail answer, edit/rename, summarize, resolve, and reopen.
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
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError, type SourceFinding } from "../platform/refusals";
import { withActivatedPage } from "../records/activation";
import { answerCommand } from "../records/activity";
import type { EventRecord } from "../records/events";
import type { EventRefusedError } from "../records/findings";
import { questionsInWords } from "../records/questions";
import { answerRef } from "../records/tasks-workflows";
import {
  isAnswer,
  loggedFragment,
  threadNames,
  threadStructure,
} from "../records/threads";
import {
  type DuplicateEventIdError,
  type PageTransactionHandle,
  withPageTransaction,
} from "../records/transaction";
import { collapse } from "../source/passages";
import type { ComposedRegistry } from "../source/registry";
import type { LoadedRevision } from "../source/revisions";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { sha256Hex } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery, DeliveryRefusedError } from "./delivery";
import { Harnesses } from "./harnesses/index";
import {
  capturePageAnchor,
  checkMessageMarkup,
  loadActiveRevision,
  newEventId,
  pageSubject,
  parseAnswerRef,
  widgetAsks,
} from "./page-ops";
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
    if (isAnswer(ev) && ev["responds"] === responds) {
      const updated = editedText.get(ev.id);
      out.push(updated !== undefined ? { ...ev, text: updated } : ev);
    }
  }
  return out;
};

/**
 * Questions asked by messages in `threadId`, mapped to whether each was asked
 * in words (`true`) rather than by an asking widget declared in `registry`
 * (`false`).
 */
export const threadQuestions = (
  events: ReadonlyArray<EventRecord>,
  threadId: string,
  registry: ComposedRegistry,
): ReadonlyMap<string, boolean> => {
  const names = threadNames(events);
  const structure = threadStructure(events);
  const asked = new Map<string, boolean>();
  for (const questionId of questionsInWords(events, names, threadId)) {
    asked.set(questionId, true);
  }
  for (const [messageId, fragment] of structure.fragments) {
    if (names.get(messageId) === threadId && widgetAsks(fragment, registry)) {
      asked.set(`message:${messageId}`, false);
    }
  }
  // Also cover opening comments whose raw text wasn't parsed as fragment yet.
  for (const ev of events) {
    if (names.get(ev.id) !== threadId) continue;
    if (asked.has(`message:${ev.id}`)) continue;
    if (widgetAsks(loggedFragment(ev), registry)) {
      asked.set(`message:${ev.id}`, false);
    }
  }
  return asked;
};

type ThreadError =
  | RefusedError
  | EventRefusedError
  | DuplicateEventIdError
  | DeliveryRefusedError
  | OwedAnswerError
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

export interface ThreadService {
  readonly openThread: (
    txn: PageTransactionHandle,
    body: string,
    options?: {
      readonly quote?: string | undefined;
      readonly element?: string | undefined;
      readonly part?: string | undefined;
      readonly title?: string | undefined;
      readonly question?: boolean | undefined;
      readonly parentTask?: string | undefined;
      readonly identity?: VoiceIdentity | undefined;
      readonly active?: LoadedRevision | null | undefined;
    },
  ) => Effect.Effect<
    readonly [EventRecord, ReadonlyArray<SourceFinding>],
    | RefusedError
    | EventRefusedError
    | DuplicateEventIdError
    | PlatformError.PlatformError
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
    txn: PageTransactionHandle,
    question: string,
    body: string,
    identity: VoiceIdentity,
    active?: LoadedRevision | null,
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
      readonly fence: (txn: PageTransactionHandle) => Effect.Effect<boolean>;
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
      readonly fence?:
        | ((txn: PageTransactionHandle) => Effect.Effect<boolean>)
        | undefined;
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
      readonly fence?:
        | ((txn: PageTransactionHandle) => Effect.Effect<boolean>)
        | undefined;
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
    | FileLock
    | Sessions
    | Harnesses
    | Claims
    | Presence
    | Delivery
  > = Layer.effect(
    Thread,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const presence = yield* Presence;
      const delivery = yield* Delivery;

      const withFsPath = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );

      const withFsPathLock = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | FileLock>,
      ): Effect.Effect<A, E> =>
        withFsPath(eff.pipe(Effect.provideService(FileLock, fileLock)));

      const resolveThreadId = (txn: PageTransactionHandle, name: string) =>
        Effect.gen(function* () {
          const { work } = yield* presence.readWork(txn.pageDir, txn.events);
          const subject = pageSubject(work, name);
          if (subject !== undefined && subject.kind === "thread") {
            return subject.id;
          }
          if (work.durable.threads.has(name)) return name;
          const byName = work.durable.thread.threadByName.get(name);
          if (byName !== undefined) return byName;
          return yield* new RefusedError({
            reason: `unknown thread or message ${JSON.stringify(name)} on ${txn.pageDir}`,
          });
        });

      const appendReplyLocked = Effect.fn("Thread.appendReplyLocked")(function* (
        txn: PageTransactionHandle,
        eventFields: Readonly<Record<string, unknown>>,
        options?: {
          readonly question?: boolean | ReadonlyArray<string> | undefined;
          readonly follow?:
            | ReadonlyArray<Readonly<Record<string, unknown>>>
            | undefined;
          readonly active?: LoadedRevision | null | undefined;
        },
      ) {
        const reading = yield* presence.readWork(txn.pageDir, txn.events, {
          preloaded: options?.active,
        });
        const work = reading.work;
        const parentId =
          typeof eventFields["parent"] === "string" ? eventFields["parent"] : "";
        const threadId =
          (work.durable.memberships.get(parentId) ?? [])[0] ??
          work.durable.thread.threadByName.get(parentId) ??
          parentId;
        const thread = work.durable.threads.get(threadId);

        const bodyText =
          typeof eventFields["text"] === "string" ? eventFields["text"] : undefined;
        let hasAskingWidget = false;
        if (bodyText !== undefined) {
          const checked = yield* withFsPath(
            checkMessageMarkup(txn.pageDir, bodyText, txn.events, {
              threadId,
              active: reading.active,
            }),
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
        const sessionId =
          typeof event["session"] === "string" ? event["session"] : undefined;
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

        if (reading.active !== null && !event["ephemeral"]) {
          event["revision"] = reading.active.revision;
        }

        const written = yield* withFsPath(txn.appendAllAdmitted([event, ...follow]));
        return written[0]!;
      });

      const openThread: ThreadService["openThread"] = Effect.fn("Thread.openThread")(
        function* (txn, body, options) {
          const active = yield* withFsPath(
            loadActiveRevision(txn.pageDir, txn.events, options?.active),
          );
          const checked = yield* withFsPath(
            checkMessageMarkup(txn.pageDir, body, txn.events, {
              active,
            }),
          );
          const hasAnchor = Boolean(
            options?.quote || options?.element || options?.part,
          );
          const revision = active?.revision ?? null;

          const event: Record<string, unknown> = {
            kind: "comment",
            author: "agent",
            ...(options?.identity ?? {}),
            ...(revision !== null ? { revision } : {}),
            text: body,
          };

          let findings: ReadonlyArray<SourceFinding> = [];
          if (hasAnchor) {
            const captured = yield* withFsPath(
              capturePageAnchor(
                txn.pageDir,
                txn.events,
                {
                  quote: options?.quote,
                  element: options?.element,
                  part: options?.part,
                },
                active,
              ),
            );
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
            event["title"] = collapse(options.title);
          }

          const { record } = yield* withFsPath(txn.appendAdmitted(event));
          return [record, findings] as const;
        },
      );

      const cmdComment: ThreadService["cmdComment"] = Effect.fn("Thread.cmdComment")(
        function* (pageDir, body, options) {
          if (body.trim().length === 0) {
            return yield* new RefusedError({ reason: "comment text cannot be empty" });
          }
          const identity = yield* harnesses.messageIdentity;
          const hasAnchor = Boolean(
            options?.quote || options?.element || options?.part,
          );
          return yield* withFsPathLock(
            withActivatedPage(pageDir, ({ tx, activation, activeReading }) =>
              Effect.gen(function* () {
                if (hasAnchor && activation.error !== null) {
                  return yield* new RefusedError({ reason: activation.error });
                }
                const [record] = yield* openThread(tx, body, {
                  ...options,
                  identity,
                  active: activeReading,
                });
                return record;
              }),
            ),
          );
        },
      );

      const askAgain: ThreadService["askAgain"] = Effect.fn("Thread.askAgain")(
        function* (txn, question, body, identity, active) {
          const messageId = question.startsWith("message:")
            ? question.slice("message:".length)
            : question;
          const name = `message:${messageId}`;
          const threadId = yield* resolveThreadId(txn, messageId).pipe(
            Effect.catchTag("RefusedError", () => Effect.undefined),
          );
          if (threadId === undefined) return null;

          const reading = yield* presence.readWork(txn.pageDir, txn.events, {
            preloaded: active,
          });
          const asked = threadQuestions(txn.events, threadId, reading.registry);
          const inWords = asked.get(name);
          if (inWords === undefined) return null;

          const owed = reading.work.replyOwed(threadId);
          if (owed !== null) {
            return yield* new OwedAnswerError({
              thread: threadId,
              reason: `thread ${threadId} owes an answer: ${answerCommand(owed, txn.pageDir)}`,
            });
          }

          const checked = yield* withFsPath(
            checkMessageMarkup(txn.pageDir, body, txn.events, {
              threadId,
              active: reading.active,
            }),
          );
          return yield* appendReplyLocked(
            txn,
            { ...identity, parent: messageId, text: body },
            {
              question: inWords && !checked.hasAskingWidget ? [name] : true,
              active: reading.active,
            },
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
            said = { text: options.text };
          } else {
            return yield* new RefusedError({
              reason: "reply requires text, --emoji, or --no-reply",
            });
          }

          const identity =
            options?.identity ?? (yield* harnesses.messageIdentity) ?? {};

          const runReply = (
            txn: PageTransactionHandle,
            active: LoadedRevision | null,
            activationError: string | null,
          ) =>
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
              const reading = yield* presence.readWork(txn.pageDir, txn.events, {
                preloaded: active,
              });
              const work = reading.work;
              const owed = work.replyOwed(threadId);
              const thread = work.durable.threads.get(threadId);

              let responds: string | undefined;
              let inHand: string | undefined;

              if (address.responds !== undefined) {
                const userMessages = (thread?.msgs ?? []).filter(
                  (m) => m.author === "user" && m["attention"] === true,
                );
                const newest = userMessages[userMessages.length - 1];
                if (newest === undefined || newest.id !== address.responds) {
                  const held =
                    owed !== null
                      ? `${answerCommand(owed, txn.pageDir)} answers the thread`
                      : `nothing in it is owed now, and \`leaf thread reply ${txn.pageDir} ${threadId}\` posts into it`;
                  return yield* new RefusedError({
                    reason: `${address.responds} is no longer the newest input in thread ${threadId}; ${held}`,
                  });
                }
                const alreadyAnswered = txn.events.some(
                  (e) => isAnswer(e) && e["responds"] === address.responds,
                );
                if (!alreadyAnswered && !ephemeral) {
                  responds = address.responds;
                }
                if (ephemeral && work.answerByInput.has(address.responds)) {
                  inHand = address.responds;
                }
              } else if (done && owed !== null && !ephemeral) {
                return yield* new RefusedError({
                  reason: `thread ${threadId} still owes an answer: ${answerCommand(owed, txn.pageDir)}`,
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
              if (options?.attempt !== undefined)
                eventFields["attempt"] = options.attempt;

              if (!ephemeral) {
                if (options?.quote || options?.element || options?.part) {
                  if (activationError !== null) {
                    return yield* new RefusedError({ reason: activationError });
                  }
                  const captured = yield* withFsPath(
                    capturePageAnchor(
                      txn.pageDir,
                      txn.events,
                      {
                        quote: options.quote,
                        element: options.element,
                        part: options.part,
                      },
                      reading.active,
                    ),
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
                  text: collapse(options.running),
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
                active: reading.active,
              });
            });

          if (ephemeral) {
            return yield* withFsPathLock(
              withPageTransaction(pageDir, {}, (txn) => runReply(txn, null, null)),
            );
          }
          return yield* withFsPathLock(
            withActivatedPage(pageDir, ({ tx, activation, activeReading }) =>
              runReply(tx, activeReading, activation.error),
            ),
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
          return yield* withFsPathLock(
            withPageTransaction(pageDir, {}, (txn) =>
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
                const { work } = yield* presence.readWork(txn.pageDir, txn.events);
                const owed = work.replyOwed(threadId);
                if (owed === null || owed.kind !== "reply") return null;
                if (!(yield* options.fence(txn))) return null;
                return yield* appendReplyLocked(txn, {
                  agent: current.claim.agent,
                  session: current.claim.id,
                  parent: owed.parent,
                  text,
                  ephemeral: true,
                });
              }),
            ),
          );
        },
      );

      const failAnswer: ThreadService["failAnswer"] = Effect.fn("Thread.failAnswer")(
        function* (pageDir, responds, failure, text, options) {
          return yield* withFsPathLock(
            withPageTransaction(pageDir, {}, (txn) =>
              Effect.gen(function* () {
                const repeated = findAttempted(txn.events, options.attempt);
                if (repeated !== undefined) return repeated;
                const { work } = yield* presence.readWork(txn.pageDir, txn.events);
                const answer = work.answerByInput.get(responds);
                if (answer === undefined) return null;
                if (options.fence !== undefined && !(yield* options.fence(txn))) {
                  return null;
                }
                if (answer.kind === "status") {
                  const target = txn.events.find((e) => e.id === responds);
                  if (target === undefined) return null;
                  return yield* delivery.recordPickup(txn, [target], {
                    phase: "failed",
                    failure,
                  });
                }
                return yield* appendReplyLocked(txn, {
                  ...(options.identity ?? {}),
                  parent: answer.parent,
                  text,
                  responds,
                  attempt: options.attempt,
                  failure,
                });
              }),
            ),
          );
        },
      );

      const cmdEdit: ThreadService["cmdEdit"] = Effect.fn("Thread.cmdEdit")(
        function* (pageDir, message, text, options) {
          const title =
            options?.title !== undefined ? collapse(options.title) : undefined;
          if (text === undefined && title === undefined) {
            return yield* new RefusedError({
              reason: "edit requires message text or --title",
            });
          }
          if (text !== undefined && text.trim().length === 0) {
            return yield* new RefusedError({ reason: "edit text cannot be empty" });
          }
          const identity = yield* harnesses.messageIdentity;

          return yield* withFsPathLock(
            withPageTransaction(pageDir, {}, (txn) =>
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
                  yield* withFsPath(
                    checkMessageMarkup(txn.pageDir, text, txn.events, {
                      replacing: message,
                    }),
                  );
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
                return yield* withFsPath(txn.appendAllAdmitted(batch));
              }),
            ),
          );
        },
      );

      const cmdSummarize: ThreadService["cmdSummarize"] = Effect.fn(
        "Thread.cmdSummarize",
      )(function* (pageDir, fromMessage, throughMessage, text, options) {
        const identity = yield* harnesses.messageIdentity;
        return yield* withFsPathLock(
          withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              if (options?.fence !== undefined && !(yield* options.fence(txn))) {
                return null;
              }
              const threadId = yield* resolveThreadId(txn, fromMessage);
              const { record } = yield* withFsPath(
                txn.appendAdmitted({
                  kind: "summary",
                  author: "agent",
                  ...(identity ?? {}),
                  thread: threadId,
                  from: fromMessage,
                  through: throughMessage,
                  text,
                  ...(options?.label !== undefined ? { label: options.label } : {}),
                }),
              );
              return record;
            }),
          ),
        );
      });

      const cmdResolve: ThreadService["cmdResolve"] = Effect.fn("Thread.cmdResolve")(
        function* (pageDir, name) {
          const identity = yield* harnesses.messageIdentity;
          return yield* withFsPathLock(
            withPageTransaction(pageDir, {}, (txn) =>
              Effect.gen(function* () {
                const threadId = yield* resolveThreadId(txn, name);
                const { record } = yield* withFsPath(
                  txn.appendAdmitted({
                    kind: "resolve",
                    author: "agent",
                    ...(identity ?? {}),
                    thread: threadId,
                  }),
                );
                return record;
              }),
            ),
          );
        },
      );

      const cmdReopen: ThreadService["cmdReopen"] = Effect.fn("Thread.cmdReopen")(
        function* (pageDir, name) {
          const identity = yield* harnesses.messageIdentity;
          return yield* withFsPathLock(
            withPageTransaction(pageDir, {}, (txn) =>
              Effect.gen(function* () {
                const threadId = yield* resolveThreadId(txn, name);
                const { record } = yield* withFsPath(
                  txn.appendAdmitted({
                    kind: "reopen",
                    author: "agent",
                    ...(identity ?? {}),
                    thread: threadId,
                  }),
                );
                return record;
              }),
            ),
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
