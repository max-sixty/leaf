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
  Predicate,
  Schema,
  Result,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { turnMessage } from "../../browser/runtime/shared/thread-readings";
import { actingOn, noteFindings } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError, type StructuredFinding } from "../platform/refusals";
import { providing, shellJoin } from "../platform/util";
import {
  activateCheckedEvent,
  withActivatedPage,
  withCheckedSource,
} from "../records/activation";
import type { WorkState } from "../records/activity";
import { type EventRecord, readEvents, withdrawnIds } from "../records/events";
import { elementAt } from "../records/findings";
import { questionsInWords } from "../records/questions";
import { type SourceCheck, checkedText } from "../records/source-checks";
import { answerRef } from "../records/tasks";
import {
  activeSummaries,
  isAnswer,
  settle,
  threadNames,
  threadStructure,
} from "../records/threads";
import {
  type PageTransactionHandle,
  withPageTransaction,
} from "../records/transaction";
import { PageServices } from "../serving/service-record";
import { type SourceDocument } from "../source/html";
import { collapse, drawnMarkup } from "../source/passages";
import { type ComposedRegistry, kindsDeclaring } from "../source/registry";
import {
  type LoadedRevision,
  RevisionCache,
  requireRevision,
} from "../source/revisions";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import { sha256Hex } from "../storage/state-home";
import { movedThreadEntries, revisionWarnings } from "./warnings";
import { Claims } from "./claims";
import { Delivery, DeliveryRefusedError } from "./delivery";
import { Harnesses } from "./harnesses/index";
import {
  type PageWorkReading,
  agentFindings,
  answerHere,
  capturePageAnchor,
  checkMessageMarkup,
  loadActiveRevision,
  loggedHere,
  pageSubject,
  parseAnswerRef,
  refusedFromFindings,
  threadMessage,
  widgetAsks,
} from "./page-ops";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { fallbackTitle, titleEvent } from "./thread-titles";
import type { ReplyAddress, ReplyOptions, VoiceIdentity } from "./thread-types";

/** What an answer that doesn't say who acts next is refused with. */
export const NEXT_UNDECLARED =
  "declare what the answer leaves with --done, --no-reply, --task TITLE, or --question";

const REFS_HINT =
  "; `leaf page state <page>` lists, under `activity.answers`, the `answer.ref` of each " +
  "update you have acknowledged and still owe an answer";

export class OwedAnswerError extends Schema.TaggedError<
  OwedAnswerError,
  { readonly brand: unique symbol }
>()("OwedAnswerError", {
  thread: Schema.String,
  reason: Schema.String,
  /** Whether the question was asked in words, which only `--question <id>` asks again. */
  inWords: Schema.Boolean,
}) {
  override get message(): string {
    return this.reason;
  }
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
  return asked;
};

export type ThreadError =
  | RefusedError
  | DeliveryRefusedError
  | OwedAnswerError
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
      /** Refuse a quote that stands more than once, where the caller can still say which. */
      readonly once?: boolean | undefined;
      readonly title?: string | undefined;
      readonly question?: boolean | undefined;
      readonly parentTask?: string | undefined;
      readonly identity?: VoiceIdentity | undefined;
      readonly active?: LoadedRevision | null | undefined;
      readonly activationError?: string | null | undefined;
    },
  ) => Effect.Effect<
    readonly [EventRecord, ReadonlyArray<StructuredFinding>],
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
    options?: {
      readonly title?: string | undefined;
      /** The record whose words `text` rewrites, refused once another has replaced them. */
      readonly base?: string | undefined;
    },
  ) => Effect.Effect<ReadonlyArray<EventRecord>, ThreadError>;
  /** The message's whole text with `words` in place of the one `quote` in it, and the
   *  record that text was read from, both for `cmdEdit`. */
  readonly reworded: (
    pageDir: string,
    message: string,
    quote: string,
    words: string,
  ) => Effect.Effect<
    { readonly text: string; readonly base?: string | undefined },
    ThreadError
  >;
  readonly cmdSummarize: (
    pageDir: string,
    fromMessage: string,
    throughMessage: string,
    text: string | undefined,
    options?: {
      readonly label?: string | undefined;
      readonly fence?:
        | ((txn: PageTransactionHandle) => Effect.Effect<boolean, ThreadError>)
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

/** The attempt an answer to `reference` makes, so sending the same one again posts once. */
const answerAttempt = (
  reference: string,
  options: ReplyOptions | undefined,
): string | undefined =>
  options?.progress || options?.attempt !== undefined
    ? options.attempt
    : `leaf-response-${sha256Hex(
        JSON.stringify([reference, options?.text ?? null, options ?? {}]),
      )}`;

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
  rewritten: SourceDocument,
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
  const out: Array<StructuredFinding> = [];
  for (const [widget, ids] of rests) {
    const at = elementAt(drawn.byId.get(widget)!.tag, widget);
    const left = !rewritten.ids.has(widget)
      ? "none"
      : [...ids].every((id) => rewritten.ids.has(id))
        ? "all"
        : "some";
    out.push(agentFindings.editAnsweredWidget(at, message, left));
  }
  return out;
};

export class Thread extends Context.Service<Thread, ThreadService>()(
  "leaf/server/agents/Thread",
) {
  static readonly layer: Layer.Layer<
    Thread,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | ChildProcessSpawner.ChildProcessSpawner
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
      const provide = yield* providing(
        FileSystem.FileSystem,
        Path.Path,
        ChildProcessSpawner.ChildProcessSpawner,
        FileLock,
        RevisionCache,
        Harnesses,
        Claims,
        PageServices,
      );
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const presence = yield* Presence;
      const delivery = yield* Delivery;

      const threadNamed = Effect.fnUntraced(function* (
        txn: PageTransactionHandle,
        work: WorkState,
        name: string,
      ) {
        const subject = pageSubject(work, name);
        if (subject !== undefined && subject.kind === "thread") {
          return subject.id;
        }
        const held = yield* loggedHere(txn.pageDir, work, name);
        return yield* refusedFromFindings([
          agentFindings.unknownComment(name, held, messageIdsOf(txn.events)),
        ]);
      }, provide);

      const resolveThreadId = (txn: PageTransactionHandle, name: string) =>
        presence
          .readWork(txn.pageDir, txn.events)
          .pipe(Effect.flatMap(({ work }) => threadNamed(txn, work, name)));

      const appendReplyLocked = Effect.fn("Thread.appendReplyLocked")(function* (
        txn: PageTransactionHandle,
        reading: PageWorkReading,
        eventFields: Readonly<Record<string, unknown>>,
        options?: {
          readonly question?: boolean | ReadonlyArray<string> | undefined;
          readonly follow?:
            | ReadonlyArray<Readonly<Record<string, unknown>>>
            | undefined;
          readonly checked?: SourceCheck | null | undefined;
        },
      ) {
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
          const checked = yield* checkMessageMarkup(
            txn.pageDir,
            "reply",
            bodyText,
            txn.events,
            {
              threadId,
              active: markupSource,
            },
          );
          if (event["progress"] && checked.hasLfElement) {
            return yield* refusedFromFindings([agentFindings.progressContent()]);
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
          !event["progress"] &&
          event["failure"] === undefined &&
          thread.title === null
        ) {
          const fallback = fallbackTitle(thread);
          if (fallback !== null) event["title"] = fallback;
        }

        if (options?.checked !== undefined && options?.checked !== null) {
          return yield* activateCheckedEvent(txn, options.checked, event, follow);
        }

        const said = event["text"];
        if (
          reading.active !== null &&
          typeof said === "string" &&
          drawnMarkup(said) !== ""
        ) {
          event["revision"] = reading.active.revision;
        }

        const written = yield* txn.appendAllAdmitted([event, ...follow]);
        return written[0]!;
      }, provide);

      const openThread: ThreadService["openThread"] = Effect.fn("Thread.openThread")(
        function* (txn, body, options) {
          const revision = yield* requireRevision(txn.pageDir, txn.events);
          const hasAnchor = Boolean(
            options?.quote || options?.element || options?.part,
          );
          if (hasAnchor && options?.activationError) {
            return yield* refusedFromFindings([
              agentFindings.invalidSource("anchor", options.activationError),
            ]);
          }
          const active = yield* loadActiveRevision(
            txn.pageDir,
            txn.events,
            options?.active,
          );
          const checked = yield* checkMessageMarkup(
            txn.pageDir,
            "comment",
            body,
            txn.events,
            { active },
          );

          const event: Record<string, unknown> = {
            kind: "comment",
            author: "agent",
            ...(options?.identity ?? {}),
            revision,
            text: body,
          };

          let findings: ReadonlyArray<StructuredFinding> = [];
          if (hasAnchor) {
            const { work } = yield* presence.readWork(txn.pageDir, txn.events, {
              preloaded: active,
            });
            const captured = yield* capturePageAnchor(
              txn.pageDir,
              txn.events,
              {
                quote: options?.quote,
                element: options?.element,
                part: options?.part,
                once: options?.once,
              },
              active,
              work,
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

          const { record } = yield* txn.appendAdmitted(event);
          return [record, findings] as const;
        },
        provide,
      );

      const cmdComment: ThreadService["cmdComment"] = Effect.fn("Thread.cmdComment")(
        function* (pageDir, body, options) {
          const identity = yield* harnesses.messageIdentity;
          const [record, findings] = yield* withActivatedPage(
            pageDir,
            ({ tx, activation, activeReading }) =>
              openThread(tx, body, {
                ...options,
                once: true,
                identity,
                active: activeReading,
                activationError: activation.error,
              }),
          );
          yield* noteFindings(...findings);
          return record;
        },
        provide,
      );

      const askAgain: ThreadService["askAgain"] = Effect.fn("Thread.askAgain")(
        function* (txn, question, body, identity, active) {
          const messageId = question.startsWith("message:")
            ? question.slice("message:".length)
            : question;
          const name = `message:${messageId}`;
          const reading = yield* presence.readWork(txn.pageDir, txn.events, {
            preloaded: active,
          });
          const threadId = yield* threadNamed(txn, reading.work, messageId).pipe(
            Effect.catchTag("RefusedError", () => Effect.undefined),
          );
          if (threadId === undefined) return null;

          const asked = threadQuestions(txn.events, threadId, reading.registry);
          const inWords = asked.get(name);
          if (inWords === undefined) return null;

          const owed = reading.work.replyOwed(threadId);
          if (owed !== null) {
            return yield* new OwedAnswerError({
              thread: threadId,
              reason: agentFindings.owedResponse(
                threadId,
                yield* answerHere(owed, txn.pageDir),
              ).text,
              inWords,
            });
          }

          const checked = yield* checkMessageMarkup(
            txn.pageDir,
            "reply",
            body,
            txn.events,
            {
              threadId,
              active: reading.active,
            },
          );
          return yield* appendReplyLocked(
            txn,
            reading,
            { ...identity, parent: messageId, text: body },
            { question: inWords && !checked.hasAskingWidget ? [name] : true },
          );
        },
        provide,
      );

      const postReply: ThreadService["postReply"] = Effect.fn("Thread.postReply")(
        function* (pageDir, address, options) {
          const progress = options?.progress ?? false;
          const noReply = options?.noReply ?? false;
          const done = options?.done ?? false;

          const said: Readonly<Record<string, unknown>> = noReply
            ? { no_reply: true }
            : options?.emoji !== undefined
              ? { emoji: options.emoji }
              : { text: options?.text ?? "" };

          const identity = options?.identity ?? (yield* harnesses.messageIdentity);

          const post = (txn: PageTransactionHandle, checked: SourceCheck | null) =>
            Effect.gen(function* () {
              // The last logical owner, even after session end or process restart;
              // another session's claim supersedes delivered references, liveness does not.
              const recorded = yield* claims.read(txn.pageDir);
              const owner = recorded?.claim.id ?? null;

              if (address.ref !== undefined) {
                const respondsId = address.responds ?? "";
                if (!txn.events.some((e) => e.id === respondsId)) {
                  return yield* new DeliveryRefusedError({
                    reason: `unknown answer reference ${JSON.stringify(address.ref)}${REFS_HINT}`,
                  });
                }
                if (address.ref !== answerRef(txn.pageDir, respondsId, owner)) {
                  return yield* new DeliveryRefusedError({
                    reason:
                      `the session this reference was delivered to no longer holds ${txn.pageDir}; ` +
                      `\`${shellJoin("leaf", "page", "claim", txn.pageDir)}\` takes the page, and the session that ` +
                      "holds it answers by the reference in its own delivery",
                  });
                }
              }

              const rawNamed = address.responds ?? address.parent ?? "";
              const attempt = answerAttempt(
                address.ref ?? answerRef(txn.pageDir, rawNamed, owner),
                options,
              );
              const sentBefore = () => {
                const record = findAttempted(txn.events, attempt);
                return (
                  record && {
                    record,
                    threadId: "",
                    canonicalDir: txn.pageDir,
                    findings: [] as ReadonlyArray<StructuredFinding>,
                    checked: null as SourceCheck | null,
                    beforeEvents: txn.events,
                    repeated: true,
                  }
                );
              };
              // An address that says which update it answers is judged by that alone.
              if (address.parent === undefined || address.responds !== undefined) {
                const before = sentBefore();
                if (before) return before;
              }

              const reading = yield* presence.readWork(txn.pageDir, txn.events);
              const work = reading.work;
              const threadId = yield* threadNamed(txn, work, rawNamed);
              const owed = work.replyOwed(threadId);
              const thread = work.durable.threads.get(threadId);
              const places =
                thread !== undefined
                  ? settle(thread).places
                  : new Map<string, number>();
              const newest = work.durable.newestInputs.get(threadId);
              const isNewest = newest !== undefined && places.get(rawNamed) === newest;

              // Naming the update a thread owes an answer answers it, as its reference
              // does, unless another live session holds the page.
              let respondsTarget = address.responds;
              if (respondsTarget === undefined && isNewest) {
                const before = sentBefore();
                if (before) return before;
                const holder = yield* claims.holder(txn.pageDir);
                const session = (yield* harnesses.fromEnv)?.session;
                if (
                  owed?.responds === rawNamed &&
                  (holder === null || holder.claim.id === session)
                ) {
                  respondsTarget = rawNamed;
                }
              }

              let named = rawNamed;
              let answered = respondsTarget === undefined;
              let settled = new Set<string>([named]);

              if (respondsTarget !== undefined) {
                const source = txn.events.find((e) => e.id === respondsTarget);
                if (source !== undefined) named = turnMessage(source);
                const place = places.get(respondsTarget);
                if (
                  thread === undefined ||
                  place === undefined ||
                  newest === undefined ||
                  place !== newest
                ) {
                  const held =
                    owed !== null
                      ? `${yield* answerHere(owed, txn.pageDir)} answers the thread`
                      : `nothing in it is owed now, and \`${shellJoin("leaf", "thread", "reply", txn.pageDir, threadId)}\` posts into it`;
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
              if (progress && answered) {
                const opened = ownTasks
                  .filter((t) => settled.has(t.id))
                  .map((t) => t.id);
                inHand = opened[opened.length - 1];
              } else if (
                progress &&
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
                !(progress && respondsTarget !== undefined)
              ) {
                const answerCmd = yield* answerHere(owed, txn.pageDir);
                if (done || noReply) {
                  return yield* refusedFromFindings([
                    agentFindings.doneWhileOwed(threadId, answerCmd),
                  ]);
                }
                advice.push(agentFindings.owedResponse(threadId, answerCmd));
              }

              const responds = answered || progress ? undefined : respondsTarget;
              if (
                responds !== undefined &&
                address.responds === undefined &&
                !(done || noReply || options?.task || options?.question)
              ) {
                return yield* new RefusedError({
                  reason: `${NEXT_UNDECLARED}, since ${responds} is an update you owe an answer; --progress posts a line that answers nothing`,
                  exitCode: 2,
                });
              }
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
              if (progress) eventFields["progress"] = true;
              if (inHand !== undefined) eventFields["start"] = { item: inHand };
              if (options?.task !== undefined) eventFields["task"] = options.task;
              if (options?.parentTask !== undefined) {
                eventFields["parent_task"] = options.parentTask;
              }
              if (
                attempt !== undefined &&
                (options?.attempt !== undefined ||
                  respondsTarget !== undefined ||
                  isNewest)
              ) {
                eventFields["attempt"] = attempt;
              }

              const placedFindings: Array<StructuredFinding> = [];
              if (checked !== null) {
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
                    const capture = (element: string | undefined) =>
                      capturePageAnchor(
                        txn.pageDir,
                        txn.events,
                        {
                          quote: options?.quote,
                          element,
                          part: options?.part,
                          once: true,
                        },
                        {
                          reading: checked.reading,
                          revision: checked.revision.candidate,
                          artifact: checked.artifact!,
                        },
                        work,
                      );
                    // Words the files don't hold, as a patch's lines, are looked for where
                    // the thread stood, and so are ones they repeat, if it holds them once.
                    const stood = thread.anchor?.element;
                    let placed = yield* Effect.result(capture(options?.element));
                    const unplaced =
                      Result.isFailure(placed) ||
                      (placed.success.findings.length > 0 &&
                        placed.success.anchor["element"] === null);
                    if (
                      unplaced &&
                      options?.element === undefined &&
                      Predicate.isString(stood)
                    ) {
                      const there = yield* Effect.result(capture(stood));
                      if (
                        Result.isSuccess(there) &&
                        (Result.isSuccess(placed) ||
                          there.success.findings.length === 0)
                      )
                        placed = there;
                    }
                    const captured = yield* Effect.fromResult(placed);
                    eventFields["anchor"] = captured.anchor;
                    placedFindings.push(...captured.findings);
                  } else if (detach) {
                    if (thread.anchor !== null) {
                      eventFields["anchor"] = null;
                    }
                  } else if ("text" in said) {
                    const moved = yield* movedThreadEntries(
                      txn.pageDir,
                      txn.events,
                      0,
                      checked,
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
              if (options?.resolve) {
                follow.push({
                  kind: "resolve",
                  author: "agent",
                  ...identity,
                  thread: threadId,
                });
              }

              const beforeEvents = [...txn.events];
              const record = yield* appendReplyLocked(txn, reading, eventFields, {
                question: options?.question,
                follow,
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
            });
          yield* presence.readAhead(pageDir);
          const outcome = yield* progress
            ? withPageTransaction(pageDir, {}, (txn) => post(txn, null))
            : withCheckedSource(pageDir, ({ tx, checked }) => post(tx, checked));

          if (!outcome.repeated) {
            const notes: Array<StructuredFinding> = [...outcome.findings];
            if (outcome.checked !== null) {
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
                ...(yield* revisionWarnings(canonicalDir, outcome.checked, {
                  events: beforeEvents,
                  activation: record,
                  after: last,
                  settled: placed ? threadId : undefined,
                }).pipe(Effect.orElseSucceed(() => []))),
              );
            }
            yield* noteFindings(...notes);
          }

          return outcome.record;
        },
        provide,
      );

      const postAnswer: ThreadService["postAnswer"] = Effect.fn("Thread.postAnswer")(
        function* (reference, options) {
          const parsed = parseAnswerRef(reference);
          if (parsed === undefined) {
            return yield* new DeliveryRefusedError({
              reason:
                `unknown answer reference ${JSON.stringify(reference)}${REFS_HINT}. ` +
                "To add to a thread, give the page and the id of a message in it",
            });
          }
          const canonical = yield* canonicalPath(parsed.pageDir).pipe(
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

          return yield* postReply(
            canonical,
            { responds: parsed.inputId, ref: reference },
            options,
          );
        },
        provide,
      );

      const postLine: ThreadService["postLine"] = Effect.fn("Thread.postLine")(
        function* (pageDir, threadId, text, options) {
          yield* presence.readAhead(pageDir);
          return yield* withPageTransaction(pageDir, {}, (txn) =>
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
              const reading = yield* presence.readWork(txn.pageDir, txn.events);
              const owed = reading.work.replyOwed(threadId);
              if (owed === null || owed.kind !== "reply") return null;
              if (!(yield* options.fence(txn))) return null;
              return yield* appendReplyLocked(txn, reading, {
                agent: current.claim.agent,
                session: current.claim.id,
                parent: owed.parent,
                text,
                progress: true,
              });
            }),
          );
        },
        provide,
      );

      const failAnswer: ThreadService["failAnswer"] = Effect.fn("Thread.failAnswer")(
        function* (pageDir, responds, failure, text, options) {
          yield* presence.readAhead(pageDir);
          return yield* withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const repeated = findAttempted(txn.events, options.attempt);
              if (repeated !== undefined) return repeated;
              const reading = yield* presence.readWork(txn.pageDir, txn.events);
              const answer = reading.work.answerByInput.get(responds);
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
              return yield* appendReplyLocked(txn, reading, {
                ...(options.identity ?? {}),
                parent: answer.parent,
                text,
                responds,
                attempt: options.attempt,
                failure,
              });
            }),
          );
        },
        provide,
      );

      const cmdEdit: ThreadService["cmdEdit"] = Effect.fn("Thread.cmdEdit")(function* (
        pageDir,
        message,
        replacement,
        options,
      ) {
        const title =
          options?.title !== undefined ? collapse(options.title) : undefined;
        const text = replacement ?? (title === undefined ? "" : undefined);
        const identity = yield* harnesses.messageIdentity;

        const [records, advice] = yield* withPageTransaction(pageDir, {}, (txn) =>
          Effect.gen(function* () {
            const batch: Array<Readonly<Record<string, unknown>>> = [];
            const notes: Array<StructuredFinding> = [];
            const { work, active } = yield* presence.readWork(txn.pageDir, txn.events);
            if (text !== undefined) {
              const { structure, threadByName } = work.durable.thread;
              // Admission says why any other message can't be edited.
              if (structure.wordedBy.has(message)) {
                const checked = yield* checkMessageMarkup(
                  txn.pageDir,
                  "edit",
                  text,
                  txn.events,
                  {
                    threadId: threadByName.get(message),
                    replacing: message,
                    active,
                  },
                );
                const target = txn.events.find((e) => e.id === message);
                if (
                  target?.kind === "reply" &&
                  target.progress &&
                  checked.hasLfElement
                ) {
                  return yield* refusedFromFindings([agentFindings.progressContent()]);
                }
                notes.push(
                  ...answeredWidgetsAdvice(txn.events, message, checked.fragment),
                );
              }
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
                ...(options?.base !== undefined ? { base: options.base } : {}),
                ...(active !== null && drawnMarkup(text) !== ""
                  ? { revision: active.revision }
                  : {}),
              });
            }
            if (title !== undefined) {
              const threadId = yield* resolveThreadId(txn, message);
              batch.push(titleEvent(threadId, title, identity));
            }
            const written = yield* txn.appendAllAdmitted(batch);
            return [written, notes] as const;
          }),
        );
        yield* noteFindings(...advice);
        return records;
      }, provide);

      const reworded: ThreadService["reworded"] = Effect.fn("Thread.reworded")(
        function* (pageDir, message, quote, words) {
          const { wordedBy } = threadStructure(yield* readEvents(pageDir));
          const standing = wordedBy.get(message);
          // Admission says why any other message can't be edited.
          if (standing === undefined) return { text: words };
          const text = String(standing["text"]);
          const parts = quote === "" ? [text] : text.split(quote);
          if (parts.length !== 2) {
            return yield* new RefusedError({
              reason:
                parts.length === 1
                  ? `--quote isn't in the message, whose text as written is ${JSON.stringify(text)}`
                  : `--quote stands ${parts.length - 1} times in the message; quote more of the words around the one to replace`,
            });
          }
          return { text: parts.join(words), base: standing.id };
        },
        provide,
      );

      const cmdSummarize: ThreadService["cmdSummarize"] = Effect.fn(
        "Thread.cmdSummarize",
      )(function* (pageDir, fromMessage, throughMessage, text, options) {
        const words = yield* checkedText(pageDir, text, { allowEmpty: true });
        const identity = yield* harnesses.messageIdentity;
        return yield* withPageTransaction(pageDir, {}, (txn) =>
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
              text: words,
              ...(options?.label !== undefined ? { label: options.label } : {}),
            });
            return record;
          }),
        );
      }, provide);

      const setThreadResolved = (kind: "resolve" | "reopen") =>
        Effect.fn("Thread.setResolved")(function* (pageDir: string, name: string) {
          const identity = yield* harnesses.messageIdentity;
          return yield* withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const threadId = yield* resolveThreadId(txn, name);
              const { record } = yield* txn.appendAdmitted({
                kind,
                author: "agent",
                ...(identity ?? {}),
                thread: threadId,
              });
              return record;
            }),
          );
        }, provide);

      return Thread.of({
        openThread,
        cmdComment,
        askAgain,
        postReply,
        postAnswer,
        postLine,
        failAnswer,
        cmdEdit,
        reworded,
        cmdSummarize,
        cmdResolve: setThreadResolved("resolve"),
        cmdReopen: setThreadResolved("reopen"),
      });
    }),
  );
}
