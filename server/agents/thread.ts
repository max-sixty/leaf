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
import { actingOn, noteFindings } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError, type StructuredFinding } from "../platform/refusals";
import { activateCheckedEvent, withActivatedPage } from "../records/activation";
import { answerCommand } from "../records/activity";
import type { EventRecord } from "../records/events";
import type { EventRefusedError } from "../records/findings";
import { loggedWords, pageReading } from "../records/projection";
import { questionsInWords } from "../records/questions";
import { type SourceCheck, checkSource, loggedId } from "../records/source-checks";
import { answerRef } from "../records/tasks-workflows";
import {
  activeSummaries,
  isAnswer,
  loggedFragment,
  threadNames,
  threadStructure,
  turnMessage,
  withdrawnIds,
} from "../records/threads";
import {
  type DuplicateEventIdError,
  type PageTransactionHandle,
  withPageTransaction,
} from "../records/transaction";
import { PageServices } from "../serving/service-record";
import { type SourceDocument } from "../source/html";
import { collapse, pagePassages } from "../source/passages";
import { type ComposedRegistry, kindsDeclaring } from "../source/registry";
import {
  type LoadedRevision,
  type RevisionCache,
  loadRevision,
} from "../source/revisions";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { sha256Hex } from "../storage/state-home";
import { movedThreadEntries, revisionAdvice } from "./advice";
import { Claims } from "./claims";
import { Delivery, DeliveryRefusedError } from "./delivery";
import { Harnesses } from "./harnesses/index";
import {
  agentFindings,
  capturePageAnchor,
  checkMessageMarkup,
  loadActiveRevision,
  mayAnswer,
  newEventId,
  newestInputPlace,
  pageSubject,
  parseAnswerRef,
  passagesLines,
  refusedFromFindings,
  threadMessage,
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
      readonly activationError?: string | null | undefined;
    },
  ) => Effect.Effect<
    readonly [EventRecord, ReadonlyArray<StructuredFinding>],
    | RefusedError
    | EventRefusedError
    | DuplicateEventIdError
    | RecordCorruptError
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
        | ((txn: PageTransactionHandle) => Effect.Effect<boolean, ThreadError>)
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

const messageIdsOf = (events: ReadonlyArray<EventRecord>): ReadonlyArray<string> => {
  const messageKinds = kindsDeclaring("message");
  return events
    .filter((e) => messageKinds.has(e.kind))
    .map((e) => e.id)
    .sort();
};

const answeredWidgetsAdvice = (
  events: ReadonlyArray<EventRecord>,
  message: string,
  rewritten: SourceDocument | null,
): ReadonlyArray<StructuredFinding> => {
  const drawn = threadStructure(events).fragments.get(message);
  if (drawn === undefined) return [];
  const withdrawn = withdrawnIds(events);
  const rests = new Map<string, ReadonlySet<string>>();
  for (const event of events) {
    if (
      event.kind === "action" &&
      !withdrawn.has(event.id) &&
      drawn.byId.has(event.widget)
    ) {
      rests.set(event.widget, new Set(event.meaning.depends));
    }
  }
  const kept = rewritten !== null ? rewritten.ids : new Set<string>();
  const out: Array<StructuredFinding> = [];
  for (const [widget, ids] of rests) {
    const rec = drawn.byId.get(widget);
    const at = rec !== undefined ? `<${rec.tag} id="${widget}">` : `#${widget}`;
    const allKept = [...ids].every((id) => kept.has(id));
    out.push(agentFindings.editAnsweredWidget(at, message, allKept));
  }
  return out;
};

const gainedLinesSince = Effect.fn("Thread.gainedLinesSince")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  since: number,
  revision: number,
): Effect.fn.Return<
  ReadonlyArray<string>,
  never,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const readLines = (rev: number) =>
    loadRevision(pageDir, rev, events).pipe(
      Effect.map((loaded) => {
        const page = pageReading(loaded.reading, events, rev);
        const words = loggedWords(page.projection);
        return passagesLines(
          pagePassages(loaded.reading.document, loaded.reading.registry, words),
        ).split("\n");
      }),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    );
  const [before, now] = yield* Effect.all([readLines(since), readLines(revision)]);
  const kept = new Set(before);
  return now
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !kept.has(line));
});

export class Thread extends Context.Service<Thread, ThreadService>()(
  "leaf/server/agents/Thread",
) {
  static readonly layer: Layer.Layer<
    Thread,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | RevisionCache
    | Sessions
    | Harnesses
    | Claims
    | Presence
    | Delivery
    | PageServices
  > = Layer.effect(
    Thread,
    Effect.gen(function* () {
      const ctx = yield* Effect.context<
        | FileSystem.FileSystem
        | Path.Path
        | FileLock
        | RevisionCache
        | Harnesses
        | Claims
        | PageServices
      >();
      const provide = Effect.provideContext(ctx);
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const presence = yield* Presence;
      const delivery = yield* Delivery;

      const resolveThreadId = (txn: PageTransactionHandle, name: string) =>
        Effect.gen(function* () {
          const { work } = yield* presence.readWork(txn.pageDir, txn.events);
          const subject = pageSubject(work, name);
          if (subject !== undefined && subject.kind === "thread") {
            return subject.id;
          }
          const held = loggedId(
            txn.pageDir,
            work,
            name,
            yield* provide(mayAnswer(txn.pageDir)),
          );
          return yield* refusedFromFindings([
            agentFindings.unknownComment(name, held, messageIdsOf(txn.events)),
          ]);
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
          readonly checked?: SourceCheck | null | undefined;
        },
      ) {
        const reading = yield* presence.readWork(txn.pageDir, txn.events, {
          preloaded: options?.active,
        });
        const work = reading.work;
        const parentId =
          typeof eventFields["parent"] === "string" ? eventFields["parent"] : "";
        const threadId =
          work.durable.thread.threadByName.get(parentId) ??
          (work.durable.memberships.get(parentId) ?? [])[0] ??
          parentId;
        const thread = work.durable.threads.get(threadId);

        const event: Record<string, unknown> = {
          kind: "reply",
          author: "agent",
          ...eventFields,
        };

        const bodyText = typeof event["text"] === "string" ? event["text"] : undefined;
        let hasAskingWidget = false;
        if (bodyText !== undefined) {
          const markupSource =
            options?.checked !== undefined && options?.checked !== null
              ? {
                  reading: options.checked.reading,
                  revision: options.checked.revision.candidate,
                }
              : reading.active;
          const checked = yield* provide(
            checkMessageMarkup(txn.pageDir, bodyText, txn.events, {
              threadId,
              active: markupSource,
            }),
          );
          if (event["ephemeral"] && checked.hasLfElement) {
            return yield* refusedFromFindings([agentFindings.ephemeralContent()]);
          }
          hasAskingWidget = checked.hasAskingWidget;
        }

        const follow = options?.follow ?? [];
        if (hasAskingWidget && follow.some((e) => e["kind"] === "resolve")) {
          return yield* refusedFromFindings([agentFindings.resolveWithOpenWork()]);
        }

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

        if (options?.checked !== undefined && options?.checked !== null) {
          return yield* provide(
            activateCheckedEvent(txn, options.checked, event, follow),
          );
        }

        if (reading.active !== null && !event["ephemeral"]) {
          event["revision"] = reading.active.revision;
        }

        const written = yield* provide(txn.appendAllAdmitted([event, ...follow]));
        return written[0]!;
      });

      const openThread: ThreadService["openThread"] = Effect.fn("Thread.openThread")(
        function* (txn, body, options) {
          const hasAnchor = Boolean(
            options?.quote || options?.element || options?.part,
          );
          if (hasAnchor && options?.activationError) {
            return yield* refusedFromFindings([
              agentFindings.invalidSource("anchor", options.activationError),
            ]);
          }
          const active = yield* provide(
            loadActiveRevision(txn.pageDir, txn.events, options?.active),
          );
          const checked = yield* provide(
            checkMessageMarkup(txn.pageDir, body, txn.events, { active }),
          );
          const revision = active?.revision ?? null;

          const event: Record<string, unknown> = {
            kind: "comment",
            author: "agent",
            ...(options?.identity ?? {}),
            ...(revision !== null ? { revision } : {}),
            text: body,
          };

          let findings: ReadonlyArray<StructuredFinding> = [];
          if (hasAnchor) {
            const { work } = yield* presence.readWork(txn.pageDir, txn.events, {
              preloaded: active,
            });
            const captured = yield* provide(
              capturePageAnchor(
                txn.pageDir,
                txn.events,
                {
                  quote: options?.quote,
                  element: options?.element,
                  part: options?.part,
                },
                active,
                work,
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

          const { record } = yield* provide(txn.appendAdmitted(event));
          return [record, findings] as const;
        },
      );

      const cmdComment: ThreadService["cmdComment"] = Effect.fn("Thread.cmdComment")(
        function* (pageDir, body, options) {
          if (body.trim().length === 0) {
            return yield* new RefusedError({ reason: "comment text cannot be empty" });
          }
          const identity = yield* harnesses.messageIdentity;
          const [record, findings] = yield* provide(
            withActivatedPage(pageDir, ({ tx, activation, activeReading }) =>
              openThread(tx, body, {
                ...options,
                identity,
                active: activeReading,
                activationError: activation.error,
              }),
            ),
          );
          yield* noteFindings(...findings);
          return record;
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
              reason: agentFindings.owedResponse(
                threadId,
                answerCommand(
                  owed,
                  txn.pageDir,
                  yield* provide(mayAnswer(txn.pageDir)),
                ),
              ).text,
            });
          }

          const checked = yield* provide(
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

          const outcome = yield* provide(
            withPageTransaction(pageDir, {}, (txn) =>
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
                if (repeated !== undefined) {
                  return {
                    record: repeated,
                    threadId: "",
                    canonicalDir: txn.pageDir,
                    findings: [] as ReadonlyArray<StructuredFinding>,
                    checked: null as SourceCheck | null,
                    beforeEvents: txn.events,
                    repeated: true,
                  };
                }

                const respondsTarget = address.responds;
                const rawNamed = respondsTarget ?? address.parent ?? "";
                const threadId = yield* resolveThreadId(txn, rawNamed);
                const reading = yield* presence.readWork(txn.pageDir, txn.events);
                const work = reading.work;
                const owed = work.replyOwed(threadId);
                const thread = work.durable.threads.get(threadId);

                let named = rawNamed;
                let answered = respondsTarget === undefined;
                let settled = new Set<string>([named]);

                if (respondsTarget !== undefined) {
                  const source = txn.events.find((e) => e.id === respondsTarget);
                  if (source !== undefined) named = turnMessage(source);
                  const { places, newest } =
                    thread !== undefined
                      ? newestInputPlace(work, thread)
                      : { places: new Map<string, number>(), newest: undefined };
                  const place = places.get(respondsTarget);
                  if (
                    thread === undefined ||
                    place === undefined ||
                    newest === undefined ||
                    place !== newest
                  ) {
                    const held =
                      owed !== null
                        ? `${answerCommand(owed, txn.pageDir, yield* provide(mayAnswer(txn.pageDir)))} answers the thread`
                        : `nothing in it is owed now, and \`leaf thread reply ${txn.pageDir} ${threadId}\` posts into it`;
                    return yield* refusedFromFindings([
                      agentFindings.supersededReply(respondsTarget, held),
                    ]);
                  }
                  settled = new Set(
                    thread.turns
                      .filter(
                        (turn) =>
                          isAnswer(turn) &&
                          turn.seq > place &&
                          (places.get(turn.responds ?? "") ?? -1) >= place,
                      )
                      .map((turn) => turn.id),
                  );
                  answered = settled.size > 0;
                }

                const ownTasks = work.durable.log.openOwnTasks;
                let inHand: string | undefined;
                if (ephemeral && answered) {
                  const opened = ownTasks
                    .filter((t) => settled.has(t.id))
                    .map((t) => t.id);
                  inHand = opened[opened.length - 1];
                } else if (
                  ephemeral &&
                  respondsTarget !== undefined &&
                  work.answerByInput.has(respondsTarget)
                ) {
                  inHand = respondsTarget;
                }

                const advice: Array<StructuredFinding> = [];
                for (const task of ownTasks) {
                  if ((done || noReply) && answered && task.thread === threadId) {
                    advice.push(
                      agentFindings.openOwnTask(
                        txn.pageDir,
                        task.id,
                        task.prompt.text ?? task.id,
                      ),
                    );
                  }
                }
                if (
                  owed !== null &&
                  answered &&
                  !(ephemeral && respondsTarget !== undefined)
                ) {
                  const answerCmd = answerCommand(
                    owed,
                    txn.pageDir,
                    yield* provide(mayAnswer(txn.pageDir)),
                  );
                  if (done || noReply) {
                    return yield* refusedFromFindings([
                      agentFindings.doneWhileOwed(threadId, answerCmd),
                    ]);
                  }
                  advice.push(agentFindings.owedResponse(threadId, answerCmd));
                }

                const responds = answered || ephemeral ? undefined : respondsTarget;
                if (noReply && responds === undefined) {
                  return yield* refusedFromFindings([
                    agentFindings.noReplyNothingOwed(threadId),
                  ]);
                }

                const parent = threadMessage(txn.events, threadId, named);
                const eventFields: Record<string, unknown> = {
                  ...identity,
                  parent,
                  ...said,
                };
                if (responds !== undefined) eventFields["responds"] = responds;
                if (ephemeral) eventFields["ephemeral"] = true;
                if (inHand !== undefined) eventFields["start"] = { item: inHand };
                if (options?.task !== undefined) eventFields["task"] = options.task;
                if (options?.parentTask !== undefined) {
                  eventFields["parent_task"] = options.parentTask;
                }
                if (options?.attempt !== undefined) {
                  eventFields["attempt"] = options.attempt;
                }

                let checked: SourceCheck | null = null;
                const placedFindings: Array<StructuredFinding> = [];
                if (!ephemeral) {
                  checked = yield* provide(checkSource(txn.pageDir, txn.events));
                  if (checked.errors.length > 0) {
                    return yield* refusedFromFindings([
                      agentFindings.invalidSource(
                        "reply",
                        checked.errors.map((e) => e.text).join("; "),
                      ),
                    ]);
                  }
                  const moving = Boolean(
                    options?.quote || options?.element || options?.part,
                  );
                  const detach = Boolean(options?.detach);
                  if (thread !== undefined) {
                    if ((moving || detach) && thread.root.holds) {
                      return yield* refusedFromFindings([
                        agentFindings.heldAnchor(threadId),
                      ]);
                    }
                    if (moving) {
                      const captured = yield* provide(
                        capturePageAnchor(
                          txn.pageDir,
                          txn.events,
                          {
                            quote: options?.quote,
                            element: options?.element,
                            part: options?.part,
                          },
                          {
                            reading: checked.reading,
                            revision: checked.revision.candidate,
                          },
                          work,
                        ),
                      );
                      eventFields["anchor"] = captured.anchor;
                      placedFindings.push(...captured.findings);
                    } else if (detach) {
                      if (thread.anchor !== null) {
                        eventFields["anchor"] = null;
                      }
                    } else if ("text" in said) {
                      const moved = yield* provide(
                        movedThreadEntries(txn.pageDir, txn.events, 0, checked),
                      );
                      const rewritten = moved.filter(
                        (m) => m.thread === threadId && m.element !== null,
                      );
                      if (rewritten.length > 0) {
                        return yield* refusedFromFindings(
                          rewritten.map((m) =>
                            agentFindings.rewrittenAnchor(m.thread, m.element!),
                          ),
                        );
                      }
                    }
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

                const beforeEvents = [...txn.events];
                const record = yield* appendReplyLocked(txn, eventFields, {
                  question: options?.question,
                  follow,
                  active: reading.active,
                  checked,
                });
                return {
                  record,
                  threadId,
                  canonicalDir: txn.pageDir,
                  findings: [...placedFindings, ...advice],
                  checked,
                  beforeEvents,
                  repeated: false,
                };
              }),
            ),
          );

          if (!outcome.repeated) {
            const notes: Array<StructuredFinding> = [...outcome.findings];
            if (outcome.record["unannounced"] && !options?.resolve) {
              notes.push(
                agentFindings.staysClosed(
                  outcome.threadId,
                  `leaf thread reopen ${outcome.canonicalDir} ${outcome.record.id}`,
                ),
              );
            }
            if (outcome.checked !== null) {
              const rev = outcome.checked.revision.candidate;
              let last = 0;
              for (const ev of outcome.beforeEvents) {
                if (
                  ev.kind === "reply" &&
                  ev.author === "agent" &&
                  ev.failure === undefined &&
                  typeof ev.revision === "number" &&
                  ev.revision > last
                ) {
                  last = ev.revision;
                }
              }
              const { record, threadId, beforeEvents, canonicalDir } = outcome;
              const placed = Object.hasOwn(record, "anchor") || options?.resolve;
              notes.push(
                ...(yield* provide(
                  revisionAdvice(canonicalDir, outcome.checked, {
                    events: beforeEvents,
                    activation: record,
                    after: last,
                    settled: placed ? threadId : undefined,
                  }),
                ).pipe(Effect.orElseSucceed(() => []))),
              );
              if (rev > last && typeof outcome.record["responds"] === "string") {
                const askedEv = outcome.beforeEvents.find(
                  (e) => e.id === outcome.record["responds"],
                );
                const askedRev =
                  askedEv !== undefined && typeof askedEv.revision === "number"
                    ? askedEv.revision
                    : 0;
                const since = Math.max(last, askedRev);
                if (askedRev > 0 && since < rev) {
                  const gained = yield* provide(
                    gainedLinesSince(
                      outcome.canonicalDir,
                      [...outcome.beforeEvents, outcome.record],
                      since,
                      rev,
                    ),
                  );
                  if (gained.length > 0) {
                    notes.push(agentFindings.newWords(gained));
                  }
                }
              }
            }
            yield* noteFindings(...notes);
          }

          return outcome.record;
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
          const canonical = yield* provide(canonicalPath(parsed.pageDir)).pipe(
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
          yield* actingOn(canonical);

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
          return yield* provide(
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
          return yield* provide(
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

          const [records, advice] = yield* provide(
            withPageTransaction(pageDir, {}, (txn) =>
              Effect.gen(function* () {
                const batch: Array<Readonly<Record<string, unknown>>> = [];
                const notes: Array<StructuredFinding> = [];
                const { work, active } = yield* presence.readWork(
                  txn.pageDir,
                  txn.events,
                );
                if (text !== undefined) {
                  const target = txn.events.find((e) => e.id === message);
                  if (target === undefined) {
                    return yield* refusedFromFindings([
                      agentFindings.unknownComment(
                        message,
                        loggedId(
                          txn.pageDir,
                          work,
                          message,
                          yield* provide(mayAnswer(txn.pageDir)),
                        ),
                        messageIdsOf(txn.events),
                      ),
                    ]);
                  }
                  if (target.author !== "agent") {
                    return yield* new RefusedError({
                      reason: `cannot edit non-agent message ${JSON.stringify(message)}`,
                    });
                  }
                  const checked = yield* provide(
                    checkMessageMarkup(txn.pageDir, text, txn.events, {
                      threadId: work.durable.thread.threadByName.get(message),
                      replacing: message,
                      active,
                    }),
                  );
                  notes.push(
                    ...answeredWidgetsAdvice(
                      txn.events,
                      message,
                      checked.hasLfElement ? checked.fragment : null,
                    ),
                  );
                  for (const summaries of activeSummaries(
                    txn.events,
                    work.durable.threads,
                  ).values()) {
                    for (const summary of summaries) {
                      if (summary.covers.includes(message)) {
                        notes.push(
                          agentFindings.editUnderSummary(
                            message,
                            summary.id,
                            summary.from,
                            summary.through,
                          ),
                        );
                      }
                    }
                  }
                  batch.push({
                    kind: "edit",
                    author: "agent",
                    ...(identity ?? {}),
                    message,
                    text,
                    ...(active !== null && checked.hasLfElement
                      ? { revision: active.revision }
                      : {}),
                  });
                }
                if (title !== undefined) {
                  const threadId = yield* resolveThreadId(txn, message);
                  batch.push(titleEvent(threadId, title, identity));
                }
                const written = yield* provide(txn.appendAllAdmitted(batch));
                return [written, notes] as const;
              }),
            ),
          );
          yield* noteFindings(...advice);
          return records;
        },
      );

      const cmdSummarize: ThreadService["cmdSummarize"] = Effect.fn(
        "Thread.cmdSummarize",
      )(function* (pageDir, fromMessage, throughMessage, text, options) {
        const identity = yield* harnesses.messageIdentity;
        return yield* provide(
          withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              if (options?.fence !== undefined && !(yield* options.fence(txn))) {
                return null;
              }
              const threadId = yield* resolveThreadId(txn, fromMessage);
              const { record } = yield* provide(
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
          return yield* provide(
            withPageTransaction(pageDir, {}, (txn) =>
              Effect.gen(function* () {
                const threadId = yield* resolveThreadId(txn, name);
                const { record } = yield* provide(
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
          return yield* provide(
            withPageTransaction(pageDir, {}, (txn) =>
              Effect.gen(function* () {
                const threadId = yield* resolveThreadId(txn, name);
                const { record } = yield* provide(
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
