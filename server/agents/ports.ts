/**
 * Clean Effect `Context.Service` ports bridging `server/agents/**` and
 * `server/commands/**` to Stage 2E-2 (`server/records/*`) and Stage 3A
 * (`server/serving/*`) with zero glue at Wave 3 cutover.
 *
 * Also supplies standalone file/log-backed default layers
 * (`EventWriterPort.fileLayer`, `PageStatePort.logLayer`,
 * `ServerControlPort.noopLayer`) so every agent service and CLI command
 * executes end-to-end against real `events.jsonl` and `observations.jsonl`
 * files without touching `server/records/*`, `server/serving/*`, or
 * `server/source/*`.
 */
import {
  Context,
  DateTime,
  type Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { jsonlLine } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
  type StartLock,
} from "../platform/file-lock";
import { randomHex } from "../platform/fs-ops";
import { RefusedError, type SourceFinding } from "../platform/refusals";
import { type EventRecord, parseEvents } from "../records/events";
import {
  canonicalPath,
  EVENTS_FILE,
  isAbsentError,
  OBSERVATIONS_FILE,
} from "../storage/files";
import { sessionKey } from "../storage/state-home";
import type { HarnessInstance } from "./harnesses/index";
import type { LiveTurn } from "./schemas";

// ============================================================================
// Canonical shared constants & pure helpers (`records/tasks.py`, `records/activity.py`)
// ============================================================================

export const UNNAMED_AGENT = "Agent";
export const PAGE_SUBJECT = "page";
export const ANSWER_REF_RE = /^([^:]+):([0-9a-f]{8}):(.+)$/;

const textEncoder = new TextEncoder();

/** Collapse runs of whitespace to single ASCII spaces and trim (`passages.collapse`). */
export const collapseWhitespace = (text: string): string =>
  text.trim().replace(/\s+/g, " ");

/** Format a percent-encoded POSIX path matching Python `urllib.parse.quote(str(p))`. */
const quotePosixPath = (rawPath: string): string =>
  rawPath.split("/").map(encodeURIComponent).join("/");

/** Build an `answer.ref` naming `(inputId, ownerSessionKeyPrefix, pageDir)`. */
export const answerRef = (
  pageDir: string,
  inputId: string,
  owner: string | null | undefined,
): string =>
  `${inputId}:${sessionKey(owner ?? "").slice(0, 8)}:${quotePosixPath(pageDir)}`;

/** Parse an `answer.ref` string into `{ inputId, ownerPrefix, pageDir }`. */
export const parseAnswerRef = (
  reference: string,
):
  | {
      readonly inputId: string;
      readonly ownerPrefix: string;
      readonly pageDir: string;
    }
  | undefined => {
  const match = ANSWER_REF_RE.exec(reference);
  if (match === null) return undefined;
  try {
    return {
      inputId: match[1]!,
      ownerPrefix: match[2]!,
      pageDir: decodeURIComponent(match[3]!),
    };
  } catch {
    return undefined;
  }
};

/** Highest `through` sequence acknowledged by any `ack` event in `events`. */
export const acknowledged = (events: ReadonlyArray<EventRecord>): number => {
  let cursor = 0;
  for (const event of events) {
    if (event.kind === "ack") {
      const through = event["through"];
      if (typeof through === "number" && Number.isInteger(through) && through > cursor) {
        cursor = through;
      }
    }
  }
  return cursor;
};

/** Whether an admitted event asks for the agent's attention (`attention: true`). */
export const requiresAgentAttention = (event: EventRecord): boolean =>
  event["attention"] === true;

/** Events past `cursor` that require the agent's attention. */
export const unacknowledged = (
  events: ReadonlyArray<EventRecord>,
  cursor: number,
): ReadonlyArray<EventRecord> =>
  events.filter((e) => e.seq > cursor && requiresAgentAttention(e));

/** Mint a unique 8-hex event id not present in `events`. */
export const newEventId = (events: ReadonlyArray<EventRecord>): string => {
  const used = new Set(events.map((e) => e.id));
  while (true) {
    const candidate = randomHex(4);
    if (!used.has(candidate)) return candidate;
  }
};

/** Build shared `task` / `task_status` / `reply.task` fields (`records/tasks.py:task_fields`). */
export const taskFields = (
  state: string | undefined,
  text: string | undefined,
  gates: ReadonlyArray<string> | undefined,
): Readonly<Record<string, unknown>> => {
  const fields: Record<string, unknown> = {};
  if (state !== undefined) fields["state"] = state;
  if (text !== undefined) {
    if (state === "on_hold") {
      fields["waiting_on"] = collapseWhitespace(text);
    } else {
      fields["detail"] = text;
    }
  }
  if (gates !== undefined && gates.length > 0) {
    fields["gates"] = [...gates];
  }
  return fields;
};

// ============================================================================
// Stage 2E-2 / 3A compatible domain shapes (`records/activity.ts`, `served-page.ts`)
// ============================================================================

export class PageUnreadableError extends Schema.TaggedError<
  PageUnreadableError,
  { readonly brand: unique symbol }
>()("PageUnreadableError", {
  pageDir: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

export interface PresenceReading {
  readonly session_alive: boolean | null;
  readonly listening: boolean;
  readonly turn_takes_input: boolean;
  readonly input_wakes: boolean;
  readonly claim_session: string | null;
  readonly claimed_at: string | null;
  readonly session_began: string | null;
  readonly turn: string | null;
  readonly turn_opened: string | null;
  readonly turn_closed: string | null;
  readonly handover: Readonly<{ readonly ts?: string | undefined }>;
  readonly unanswered_wake: string | null;
  readonly live_turn: LiveTurn | null;
  readonly cursor: number;
}

export interface ClaimantTurn {
  readonly running: boolean;
  readonly ended: DateTime.DateTime | null;
  readonly renewed: DateTime.DateTime | null;
  readonly step: "working" | "terminal" | null;
  readonly step_since: DateTime.DateTime | null;
}

export type AnswerAddress =
  | {
      readonly kind: "reply";
      readonly parent: string;
      readonly responds: string;
      readonly ref?: string | undefined;
    }
  | {
      readonly kind: "status";
      readonly action: string;
      readonly ref?: string | undefined;
    };

interface SubjectRef {
  readonly kind: string;
  readonly id?: string | undefined;
}

export interface ServedAnswerItem {
  readonly id: string;
  readonly input: string;
  readonly seq: number;
  readonly task: string;
  readonly queued: boolean;
  readonly handling: boolean;
  readonly state: string;
  readonly reason: string | null;
  readonly subject: SubjectRef;
  readonly answer: AnswerAddress;
  readonly thread?: string | null | undefined;
}

export interface OwnTaskItem {
  readonly id: string;
  readonly state: string;
  readonly reason: string | null;
  readonly thread: string | null;
  readonly prompt: Readonly<{ readonly text: string; readonly target?: string | null }>;
  readonly waiting_on: string | null;
  readonly source: Readonly<{ readonly kind: "task"; readonly id: string; readonly subject: SubjectRef }>;
}

export interface RunningWorkItem {
  readonly id: string;
  readonly item: string;
  readonly label: string;
  readonly text: string;
  readonly since: string;
}

export interface ThreadDigest {
  readonly id: string;
  readonly title: string | null;
  readonly resolved: string | null;
  readonly closed_by_user: boolean;
  readonly anchor: Readonly<Record<string, unknown>> | null;
  readonly about?: Readonly<Record<string, unknown>> | undefined;
  readonly messages: ReadonlyArray<EventRecord>;
  readonly turns: ReadonlyArray<EventRecord>;
  readonly summaries: ReadonlyArray<
    Readonly<{
      readonly id: string;
      readonly from: string;
      readonly through: string;
      readonly text: string;
      readonly covers: ReadonlyArray<string>;
    }>
  >;
  readonly summary_hint?: Readonly<{ readonly from: string; readonly through: string }> | undefined;
}

interface QuestionSummary {
  readonly id: string;
  readonly thread: string | null;
  readonly message: string | null;
  readonly state: string;
  readonly next_actor: string | null;
  readonly prompt: Readonly<{ readonly text?: string | null }>;
  readonly source: Readonly<{ readonly kind: string; readonly id: string }>;
}

export interface PageActivityState {
  readonly status: "running" | "stalled" | "waiting" | "idle";
  readonly presence: "here" | "away" | "gone";
  readonly intervention: "terminal" | "nudge" | "reclaim" | null;
  readonly listening: boolean;
  readonly answers: ReadonlyArray<ServedAnswerItem>;
  readonly own_tasks: ReadonlyArray<OwnTaskItem>;
  readonly workflows: ReadonlyArray<ServedAnswerItem>;
  readonly running: ReadonlyArray<RunningWorkItem>;
}

export interface WorkSnapshot {
  readonly pageDir: string;
  readonly title: string;
  readonly revision: number | null;
  readonly events: ReadonlyArray<EventRecord>;
  readonly presence: PresenceReading;
  readonly activity: PageActivityState;
  readonly answers: ReadonlyArray<ServedAnswerItem>;
  readonly answersByInput: ReadonlyMap<string, ServedAnswerItem>;
  readonly answersLeft: ReadonlyArray<ServedAnswerItem>;
  readonly turnAnswers: ReadonlyArray<ServedAnswerItem>;
  readonly dueOwnTasks: ReadonlyArray<OwnTaskItem>;
  readonly openOwnTasks: ReadonlyArray<OwnTaskItem>;
  readonly markedRunning: ReadonlyArray<RunningWorkItem>;
  readonly agentInputIds: ReadonlySet<string>;
  readonly threads: ReadonlyMap<string, ThreadDigest>;
  readonly questions: ReadonlyArray<QuestionSummary>;
  readonly workListQuestions: ReadonlyArray<
    Readonly<{ readonly id: string; readonly kind: string; readonly also: ReadonlyArray<string> }>
  >;
  readonly memberships: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly within: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly eventFacts: (
    batch: ReadonlyArray<EventRecord>,
  ) => ReadonlyMap<string, Readonly<Record<string, unknown>>>;
  readonly handlingClauses: (
    batch: ReadonlyArray<Readonly<Record<string, unknown>>>,
    digests: ReadonlyArray<Readonly<Record<string, unknown>>>,
    onHold: ReadonlyArray<Readonly<Record<string, unknown>>>,
    commandIds: ReadonlySet<string>,
  ) => {
    readonly handling: Readonly<Record<string, string>>;
    readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
  };
  readonly batchThreads: (
    batch: ReadonlyArray<EventRecord>,
    options: { readonly whole?: boolean | undefined; readonly besideLine?: boolean | undefined },
  ) => ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly replyOwed: (threadId: string) => AnswerAddress | undefined;
  readonly changesSince: (toldSeq: number) => ReadonlyArray<EventRecord>;
  readonly summaryHint: (
    threadId: string,
  ) => { readonly from: string; readonly through: string } | undefined;
  readonly pageSubject: (
    name: string,
  ) => { readonly kind: "thread" | "widget" | "element"; readonly id: string } | undefined;
  readonly pagePassagesText: (revision?: number | null) => Effect.Effect<string>;
}

/** Command string answering an `AnswerAddress` (`activity.answer_command`). */
export const formatAnswerCommand = (
  answer: AnswerAddress,
  pageDir: string,
  mayReceive = true,
): string => {
  if (answer.kind === "status") {
    return `\`leaf task status ${pageDir} ${answer.action} done\``;
  }
  if (answer.ref !== undefined) {
    return `\`leaf thread reply ${answer.ref}\``;
  }
  const claimClause = mayReceive
    ? ""
    : ` (\`leaf page claim ${pageDir}\` first, since this session does not hold the page)`;
  return (
    "`leaf thread reply <answer.ref>` with the `answer.ref` that " +
    `\`leaf wait ${pageDir}\` delivers for ${answer.responds}${claimClause}`
  );
};

/** All ids under which a work item (`ServedAnswerItem` or `OwnTaskItem`) is tracked. */
export const itemIds = (
  item: Pick<ServedAnswerItem, "id" | "input"> | Pick<OwnTaskItem, "id">,
): ReadonlySet<string> => {
  const ids = new Set<string>([item.id]);
  if ("input" in item && item.input) ids.add(item.input);
  return ids;
};

/** Format owed updates for wake/remedy prose (`activity.unanswered`). */
export const formatUnanswered = (
  items: ReadonlyArray<ServedAnswerItem>,
  pageDir: string,
  qualifier?: string,
): string => {
  const count = items.length;
  const word = qualifier
    ? `${count} ${qualifier} ${count === 1 ? "update" : "updates"}`
    : `${count} ${count === 1 ? "update" : "updates"}`;
  const commands = items.map((item) => formatAnswerCommand(item.answer, pageDir));
  return `${word} owed an answer (${commands.join("; ")})`;
};

/** Format due own tasks for wake/remedy prose (`activity.own_task_choices`). */
export const formatOwnTaskChoices = (
  tasks: ReadonlyArray<OwnTaskItem>,
  pageDir: string,
): string => {
  const listed = tasks.map(
    (task) => `"${task.prompt.text}" (${task.id})`,
  );
  return (
    `${tasks.length === 1 ? "an open task" : `${tasks.length} open tasks`} waiting: ` +
    `${listed.join(", ")}. Run \`leaf task status ${pageDir} <id> running|later|on_hold|done|dropped\``
  );
};

/** Format currently marked running items with ages (`activity.running_list`). */
export const formatRunningList = (
  items: ReadonlyArray<RunningWorkItem>,
  now: DateTime.DateTime,
): string => {
  const nowMs = DateTime.toEpochMillis(now);
  const parts = items.map((item) => {
    const parsed = DateTime.make(item.since);
    const ageMin = Option.isSome(parsed)
      ? Math.max(0, Math.round((nowMs - DateTime.toEpochMillis(parsed.value)) / 60_000))
      : 0;
    return `${item.item} ("${item.text}", ${ageMin}m)`;
  });
  return `marked running: ${parts.join("; ")}`;
};

// ============================================================================
// Port 1: EventWriterPort (serialized events.jsonl + observations.jsonl writes)
// ============================================================================

export interface PageTransactionContext {
  readonly pageDir: string;
  readonly events: ReadonlyArray<EventRecord>;
  readonly cursor: number;
  readonly appendAdmitted: (
    event: Readonly<Record<string, unknown>>,
    options?: {
      readonly voice?: Readonly<{ readonly agent: string; readonly session?: string }> | undefined;
    },
  ) => Effect.Effect<
    { readonly record: EventRecord; readonly appended: boolean },
    RefusedError | PlatformError.PlatformError
  >;
  readonly appendAllAdmitted: (
    events: ReadonlyArray<Readonly<Record<string, unknown>>>,
    options?: {
      readonly voice?: Readonly<{ readonly agent: string; readonly session?: string }> | undefined;
    },
  ) => Effect.Effect<
    ReadonlyArray<EventRecord>,
    RefusedError | PlatformError.PlatformError
  >;
}

export interface EventWriterService {
  readonly withTransaction: <A, E, R>(
    pageDir: string,
    use: (txn: PageTransactionContext) => Effect.Effect<A, E, R>,
    options?: { readonly deadline?: Duration.Input | undefined },
  ) => Effect.Effect<
    A,
    E | PlatformError.PlatformError | FileLockError | LockTimeoutError,
    R
  >;
  readonly readEvents: (
    pageDir: string,
  ) => Effect.Effect<ReadonlyArray<EventRecord>, PlatformError.PlatformError>;
  readonly appendObservation: (
    pageDir: string,
    record: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<void>;
  readonly notePages: (
    pageDirs: ReadonlyArray<string>,
    record: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<void>;
  readonly recordWatch: (
    pageDirs: ReadonlyArray<string>,
    sessionId: string,
    beganEpochSeconds: number,
    ended: string,
  ) => Effect.Effect<void>;
  readonly recordFollower: (
    pageDirs: ReadonlyArray<string>,
    sessionId: string,
  ) => Effect.Effect<void>;
  readonly recordCommand: (
    command: string,
    outcome?: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<void>;
}

export class EventWriterPort extends Context.Service<
  EventWriterPort,
  EventWriterService
>()("leaf/server/agents/EventWriterPort") {
  /**
   * Real file-backed `EventWriterPort` operating directly on `events.jsonl`
   * (serialized with `FileLock.withLock(..., { openExisting: true })`) and
   * `observations.jsonl`.
   */
  static readonly fileLayer: Layer.Layer<
    EventWriterPort,
    never,
    FileSystem.FileSystem | Path.Path | FileLock
  > = Layer.effect(
    EventWriterPort,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;

      const withFsPath = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );

      const readEvents = Effect.fn("EventWriterPort.readEvents")(function* (
        pageDir: string,
      ): Effect.fn.Return<ReadonlyArray<EventRecord>, PlatformError.PlatformError> {
        const canonical = yield* withFsPath(canonicalPath(pageDir));
        const bytes = yield* fs.readFile(pathService.join(canonical, EVENTS_FILE));
        return parseEvents(bytes);
      });

      const withTransaction = <A, E, R>(
        pageDir: string,
        use: (txn: PageTransactionContext) => Effect.Effect<A, E, R>,
        options?: { readonly deadline?: Duration.Input | undefined },
      ): Effect.Effect<
        A,
        E | PlatformError.PlatformError | FileLockError | LockTimeoutError,
        R
      > =>
        Effect.gen(function* () {
          const canonical = yield* withFsPath(canonicalPath(pageDir));
          const eventsPath = pathService.join(canonical, EVENTS_FILE);
          return yield* fileLock.withLock(
            eventsPath,
            () =>
              Effect.gen(function* () {
                const rawBytes = yield* fs.readFile(eventsPath);
                const mutableEvents: Array<EventRecord> = [...parseEvents(rawBytes)];
                const needsLeadingNewline =
                  rawBytes.byteLength > 0 && rawBytes[rawBytes.byteLength - 1] !== 0x0a;
                let leadingHandled = !needsLeadingNewline;

                const appendAllAdmitted = (
                  incoming: ReadonlyArray<Readonly<Record<string, unknown>>>,
                  appendOpts?: {
                    readonly voice?:
                      | Readonly<{ readonly agent: string; readonly session?: string }>
                      | undefined;
                  },
                ): Effect.Effect<
                  ReadonlyArray<EventRecord>,
                  RefusedError | PlatformError.PlatformError
                > =>
                  Effect.gen(function* () {
                    if (incoming.length === 0) return [];
                    const now = DateTime.formatIso(yield* DateTime.now);
                    const stamped: Array<EventRecord> = [];
                    const rawLines: Array<string> = [];
                    const usedIds = new Set(mutableEvents.map((e) => e.id));

                    for (const item of incoming) {
                      let id =
                        typeof item["id"] === "string" && item["id"].length > 0
                          ? item["id"]
                          : undefined;
                      if (id === undefined) {
                        do {
                          id = randomHex(4);
                        } while (usedIds.has(id));
                      } else if (usedIds.has(id)) {
                        return yield* new RefusedError({
                          reason: `duplicate event id ${id}`,
                        });
                      }
                      usedIds.add(id);

                      const author =
                        typeof item["author"] === "string" ? item["author"] : "agent";
                      const kind =
                        typeof item["kind"] === "string" ? item["kind"] : "comment";
                      const seq = mutableEvents.length + stamped.length + 1;
                      const voiceFields =
                        author === "agent" && appendOpts?.voice !== undefined
                          ? {
                              agent:
                                typeof item["agent"] === "string"
                                  ? item["agent"]
                                  : appendOpts.voice.agent,
                              ...(typeof item["session"] === "string"
                                ? {}
                                : appendOpts.voice.session !== undefined
                                  ? { session: appendOpts.voice.session }
                                  : {}),
                            }
                          : {};

                      const stored: Record<string, unknown> = {
                        ...item,
                        ...voiceFields,
                        id,
                        kind,
                        author,
                        ts: typeof item["ts"] === "string" ? item["ts"] : now,
                      };
                      rawLines.push(jsonlLine(stored));
                      stamped.push({ ...stored, seq } as EventRecord);
                    }

                    const prefix = leadingHandled ? "" : "\n";
                    leadingHandled = true;
                    const payload = `${prefix}${rawLines.join("\n")}\n`;
                    yield* fs.writeFile(eventsPath, textEncoder.encode(payload), {
                      flag: "a",
                    });
                    mutableEvents.push(...stamped);
                    return stamped;
                  });

                const appendAdmitted = (
                  event: Readonly<Record<string, unknown>>,
                  appendOpts?: {
                    readonly voice?:
                      | Readonly<{ readonly agent: string; readonly session?: string }>
                      | undefined;
                  },
                ): Effect.Effect<
                  { readonly record: EventRecord; readonly appended: boolean },
                  RefusedError | PlatformError.PlatformError
                > =>
                  Effect.gen(function* () {
                    const attempt =
                      typeof event["attempt"] === "string" ? event["attempt"] : undefined;
                    if (attempt !== undefined) {
                      const existing = mutableEvents.find(
                        (e) => e["attempt"] === attempt,
                      );
                      if (existing !== undefined) {
                        return { record: existing, appended: false };
                      }
                    }
                    const [written] = yield* appendAllAdmitted([event], appendOpts);
                    return { record: written!, appended: true };
                  });

                const txn: PageTransactionContext = {
                  pageDir: canonical,
                  get events() {
                    return mutableEvents;
                  },
                  get cursor() {
                    return acknowledged(mutableEvents);
                  },
                  appendAdmitted,
                  appendAllAdmitted,
                };
                return yield* use(txn);
              }),
            { openExisting: true, deadline: options?.deadline },
          );
        });

      const appendObservation = (
        pageDir: string,
        record: Readonly<Record<string, unknown>>,
      ): Effect.Effect<void> =>
        Effect.gen(function* () {
          const ts = DateTime.formatIso(yield* DateTime.now);
          const line = `${jsonlLine({ source: "server", ts, ...record })}\n`;
          const obsPath = pathService.join(pageDir, OBSERVATIONS_FILE);
          yield* fs.writeFile(obsPath, textEncoder.encode(line), { flag: "a" });
        }).pipe(Effect.ignore);

      const notePages = (
        pageDirs: ReadonlyArray<string>,
        record: Readonly<Record<string, unknown>>,
      ): Effect.Effect<void> =>
        Effect.forEach(pageDirs, (dir) => appendObservation(dir, record), {
          discard: true,
        });

      const recordWatch = (
        pageDirs: ReadonlyArray<string>,
        sessionId: string,
        beganEpochSeconds: number,
        ended: string,
      ): Effect.Effect<void> =>
        notePages(pageDirs, {
          type: "watch_ended",
          session: sessionId,
          began: beganEpochSeconds,
          ended,
        });

      const recordFollower = (
        pageDirs: ReadonlyArray<string>,
        sessionId: string,
      ): Effect.Effect<void> =>
        notePages(pageDirs, {
          type: "follower_started",
          session: sessionId,
        });

      return EventWriterPort.of({
        withTransaction,
        readEvents,
        appendObservation,
        notePages,
        recordWatch,
        recordFollower,
        recordCommand: () => Effect.void,
      });
    }),
  );
}

// ============================================================================
// Port 2: PageStatePort (Stage 2E-2 page folds, source activation & checks)
// ============================================================================

interface SourceActivationResult {
  readonly revision: number | null;
  readonly error: string | null;
}

export interface PageStateService {
  readonly readWork: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    present: PresenceReading,
    now: DateTime.DateTime,
  ) => Effect.Effect<WorkSnapshot, PageUnreadableError | PlatformError.PlatformError>;
  readonly writeRefusal: (
    pageDir: string,
  ) => Effect.Effect<SourceFinding | undefined>;
  readonly renewLayer: (
    pageDir: string,
    sessionId: string | null,
    options?: { readonly deadline?: Duration.Input | undefined },
  ) => Effect.Effect<SourceFinding | undefined, PageUnreadableError | RefusedError>;
  readonly pageReadingStamp: (
    pageDir: string,
  ) => Effect.Effect<string, PageUnreadableError | PlatformError.PlatformError>;
  readonly activateSource: (
    pageDir: string,
    txn: PageTransactionContext,
  ) => Effect.Effect<SourceActivationResult, PlatformError.PlatformError>;
  readonly checkMessageMarkup: (
    pageDir: string,
    kind: "comment" | "reply" | "edit",
    body: string,
    events: ReadonlyArray<EventRecord>,
    options?: {
      readonly thread?: string | undefined;
      readonly replacing?: string | undefined;
      readonly ephemeral?: boolean | undefined;
    },
  ) => Effect.Effect<{ readonly hasAskingWidget: boolean }, RefusedError>;
  readonly captureAnchor: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    target: {
      readonly quote?: string | undefined;
      readonly element?: string | undefined;
      readonly part?: string | undefined;
    },
  ) => Effect.Effect<
    {
      readonly anchor: Readonly<Record<string, unknown>>;
      readonly findings: ReadonlyArray<SourceFinding>;
    },
    RefusedError
  >;
  readonly fixPageSource: (
    pageDir: string,
    txn: PageTransactionContext,
    edit: { readonly words: string; readonly replacement: string },
  ) => Effect.Effect<
    { readonly old: string; readonly new: string } | undefined,
    PlatformError.PlatformError
  >;
}

/**
 * Pure log-only fold building a `WorkSnapshot` directly from `events.jsonl`
 * for standalone operation before Wave 3 wires in Stage 2E-2's full `WorkState`.
 */
const foldLogWorkSnapshot = (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  present: PresenceReading,
): WorkSnapshot => {
  const byId = new Map<string, EventRecord>();
  const threadOf = new Map<string, string>();
  const threads = new Map<
    string,
    {
      id: string;
      title: string | null;
      resolved: string | null;
      closedByUser: boolean;
      anchor: Readonly<Record<string, unknown>> | null;
      messages: Array<EventRecord>;
      turns: Array<EventRecord>;
      summaries: Array<{
        id: string;
        from: string;
        through: string;
        text: string;
        covers: ReadonlyArray<string>;
      }>;
    }
  >();

  const answeredInputs = new Set<string>();
  const startedItems = new Map<string, { text: string; ts: string; turn?: string | null }>();
  const ownTasksMap = new Map<string, OwnTaskItem>();
  const openQuestions: Array<QuestionSummary> = [];
  let latestRevision: number | null = null;
  const withdrawn = new Set<string>();

  for (const event of events) {
    byId.set(event.id, event);
    if (event.kind === "undo" && typeof event["undoes"] === "string") {
      withdrawn.add(event["undoes"]);
    }
    if (
      event.kind === "activation" &&
      typeof event["revision"] === "number" &&
      Number.isInteger(event["revision"])
    ) {
      latestRevision = Math.max(latestRevision ?? 0, event["revision"]);
    }
  }

  for (const event of events) {
    if (withdrawn.has(event.id)) continue;

    if (event.kind === "comment") {
      threadOf.set(event.id, event.id);
      threads.set(event.id, {
        id: event.id,
        title: typeof event["title"] === "string" ? event["title"] : null,
        resolved: null,
        closedByUser: false,
        anchor: Predicate.isObject(event["anchor"])
          ? (event["anchor"] as Readonly<Record<string, unknown>>)
          : null,
        messages: [event],
        turns: [event],
        summaries: [],
      });
      if (event.author === "agent" && event["question"]) {
        openQuestions.push({
          id: `message:${event.id}`,
          thread: event.id,
          message: event.id,
          state: "waiting",
          next_actor: "user",
          prompt: { text: typeof event["text"] === "string" ? event["text"] : null },
          source: { kind: "message", id: event.id },
        });
      }
    } else if (event.kind === "reply") {
      const parent = typeof event["parent"] === "string" ? event["parent"] : "";
      const tid = threadOf.get(parent) ?? parent;
      threadOf.set(event.id, tid);
      const thread = threads.get(tid);
      if (thread !== undefined) {
        if (!event["no_reply"]) thread.messages.push(event);
        thread.turns.push(event);
        if (typeof event["title"] === "string" && thread.title === null) {
          thread.title = event["title"];
        }
        if (event.author === "user" && thread.resolved !== null) {
          thread.resolved = null;
          thread.closedByUser = false;
        } else if (
          event.author === "agent" &&
          !event["ephemeral"] &&
          !event["failure"] &&
          !event["unannounced"]
        ) {
          thread.resolved = null;
          thread.closedByUser = false;
        }
      }
      if (
        event.author === "agent" &&
        typeof event["responds"] === "string" &&
        !event["failure"] &&
        !event["ephemeral"]
      ) {
        answeredInputs.add(event["responds"]);
        startedItems.delete(event["responds"]);
      }
      if (event["start"] && Predicate.isObject(event["start"])) {
        const startItem = (event["start"] as { item?: unknown }).item;
        if (typeof startItem === "string" && typeof event["text"] === "string") {
          startedItems.set(startItem, {
            text: event["text"],
            ts: event.ts,
            turn: typeof event["turn"] === "string" ? event["turn"] : null,
          });
        }
      }
      if (Predicate.isObject(event["task"])) {
        const t = event["task"] as Record<string, unknown>;
        ownTasksMap.set(event.id, {
          id: event.id,
          state: typeof t["state"] === "string" ? t["state"] : "waiting",
          reason: null,
          thread: tid || null,
          prompt: { text: typeof t["title"] === "string" ? t["title"] : "" },
          waiting_on: typeof t["waiting_on"] === "string" ? t["waiting_on"] : null,
          source: { kind: "task", id: event.id, subject: { kind: "thread", id: tid } },
        });
      }
    } else if (event.kind === "edit" && typeof event["message"] === "string") {
      const tid = threadOf.get(event["message"]);
      const thread = tid !== undefined ? threads.get(tid) : undefined;
      if (thread !== undefined) {
        const idx = thread.messages.findIndex((m) => m.id === event["message"]);
        if (idx !== -1 && typeof event["text"] === "string") {
          thread.messages[idx] = { ...thread.messages[idx]!, text: event["text"] };
        }
      }
    } else if (event.kind === "thread_title" && typeof event["thread"] === "string") {
      const thread = threads.get(event["thread"]);
      if (thread !== undefined && typeof event["title"] === "string") {
        thread.title = event["title"];
      }
    } else if (event.kind === "resolve" && typeof event["thread"] === "string") {
      const thread = threads.get(event["thread"]);
      if (thread !== undefined) {
        thread.resolved = event.author;
        thread.closedByUser = event.author === "user";
      }
    } else if (event.kind === "reopen" && typeof event["thread"] === "string") {
      const thread = threads.get(event["thread"]);
      if (thread !== undefined) {
        thread.resolved = null;
        thread.closedByUser = false;
      }
    } else if (event.kind === "summary" && typeof event["thread"] === "string") {
      const thread = threads.get(event["thread"]);
      if (
        thread !== undefined &&
        typeof event["from"] === "string" &&
        typeof event["through"] === "string"
      ) {
        const ids = thread.messages.map((m) => m.id);
        const start = ids.indexOf(event["from"]);
        const end = ids.indexOf(event["through"]);
        const covers =
          start !== -1 && end !== -1 && start <= end ? ids.slice(start, end + 1) : [];
        thread.summaries.push({
          id: event.id,
          from: event["from"],
          through: event["through"],
          text: typeof event["text"] === "string" ? event["text"] : "",
          covers,
        });
      }
    } else if (event.kind === "handover") {
      startedItems.clear();
    } else if (event.kind === "start" && typeof event["item"] === "string") {
      startedItems.set(event["item"], {
        text: typeof event["text"] === "string" ? event["text"] : "",
        ts: event.ts,
        turn: typeof event["turn"] === "string" ? event["turn"] : null,
      });
    } else if (event.kind === "task") {
      const rawSubject = event["subject"];
      const subject: SubjectRef =
        Predicate.isObject(rawSubject) && typeof rawSubject["kind"] === "string"
          ? {
              kind: rawSubject["kind"],
              ...(typeof rawSubject["id"] === "string" ? { id: rawSubject["id"] } : {}),
            }
          : { kind: "page" };
      ownTasksMap.set(event.id, {
        id: event.id,
        state: typeof event["state"] === "string" ? event["state"] : "waiting",
        reason: null,
        thread: subject.kind === "thread" ? (subject.id ?? null) : null,
        prompt: { text: typeof event["title"] === "string" ? event["title"] : "" },
        waiting_on: typeof event["waiting_on"] === "string" ? event["waiting_on"] : null,
        source: { kind: "task", id: event.id, subject },
      });
    } else if (event.kind === "task_status" && typeof event["item"] === "string") {
      const targetId = event["item"];
      const nextState = typeof event["state"] === "string" ? event["state"] : "waiting";
      startedItems.delete(targetId);
      const existing = ownTasksMap.get(targetId);
      if (existing !== undefined) {
        ownTasksMap.set(targetId, {
          ...existing,
          state:
            nextState === "done" || nextState === "failed" || nextState === "dropped"
              ? "ended"
              : nextState,
          reason:
            nextState === "done" || nextState === "failed" || nextState === "dropped"
              ? nextState
              : null,
          waiting_on:
            nextState === "on_hold" && typeof event["waiting_on"] === "string"
              ? event["waiting_on"]
              : null,
        });
      } else if (nextState === "done") {
        answeredInputs.add(targetId);
      }
    }
  }

  // Opened pickups determine which session was handed each update.
  const newestOpenedOwner = new Map<string, string | null>();
  for (const event of events) {
    if (event.kind === "pickup" && event["phase"] === "opened" && !event["reminder"]) {
      const ids = Array.isArray(event["events"]) ? event["events"] : [];
      const owner = typeof event["session"] === "string" ? event["session"] : null;
      for (const id of ids) {
        if (typeof id === "string") newestOpenedOwner.set(id, owner);
      }
    }
  }

  const answers: Array<ServedAnswerItem> = [];
  const answersByInput = new Map<string, ServedAnswerItem>();
  const agentInputIds = new Set<string>();
  const memberships = new Map<string, ReadonlyArray<string>>();

  for (const event of events) {
    const tid = threadOf.get(event.id);
    memberships.set(event.id, tid !== undefined ? [tid] : []);
    if (withdrawn.has(event.id)) continue;
    if (event.author !== "user" || !requiresAgentAttention(event)) continue;
    if (answeredInputs.has(event.id)) continue;

    if (event.kind === "comment" || event.kind === "reply") {
      const thread = tid !== undefined ? threads.get(tid) : undefined;
      if (thread?.resolved !== null) continue;
      agentInputIds.add(event.id);
      const ownerMatches =
        present.claim_session !== null &&
        newestOpenedOwner.get(event.id) === present.claim_session;
      const address: AnswerAddress = {
        kind: "reply",
        parent: event.id,
        responds: event.id,
        ...(ownerMatches || event.seq > present.cursor
          ? { ref: answerRef(pageDir, event.id, present.claim_session) }
          : {}),
      };
      const handling = startedItems.has(event.id);
      const item: ServedAnswerItem = {
        id: event.id,
        input: event.id,
        seq: event.seq,
        task: event.id,
        queued: false,
        handling,
        state: handling ? "running" : "waiting",
        reason: null,
        subject: { kind: "thread", id: tid ?? event.id },
        answer: address,
        thread: tid ?? event.id,
      };
      answers.push(item);
      answersByInput.set(event.id, item);
    } else if (event.kind === "action") {
      agentInputIds.add(event.id);
      const widget = typeof event["widget"] === "string" ? event["widget"] : event.id;
      const address: AnswerAddress = {
        kind: "status",
        action: event.id,
        ref: answerRef(pageDir, event.id, present.claim_session),
      };
      const handling = startedItems.has(event.id);
      const item: ServedAnswerItem = {
        id: event.id,
        input: event.id,
        seq: event.seq,
        task: event.id,
        queued: false,
        handling,
        state: handling ? "running" : "waiting",
        reason: null,
        subject: { kind: "widget", id: widget },
        answer: address,
        thread: null,
      };
      answers.push(item);
      answersByInput.set(event.id, item);
    }
  }

  const openOwnTasks = [...ownTasksMap.values()].filter((t) => t.state !== "ended");
  const dueOwnTasks = openOwnTasks.filter(
    (t) => t.state === "waiting" && !startedItems.has(t.id),
  );
  const answersLeft = answers.filter(
    (a) => !a.handling && a.seq <= present.cursor,
  );
  const turnAnswers = answers.filter((a) => !a.handling);

  const markedRunning: Array<RunningWorkItem> = [];
  for (const [itemId, start] of startedItems) {
    const task = ownTasksMap.get(itemId);
    const ans = answersByInput.get(itemId);
    if (task !== undefined && task.state !== "ended") {
      markedRunning.push({
        id: itemId,
        item: itemId,
        label: task.prompt.text,
        text: start.text,
        since: start.ts,
      });
    } else if (ans !== undefined) {
      markedRunning.push({
        id: itemId,
        item: itemId,
        label: ans.subject.id ?? itemId,
        text: start.text,
        since: start.ts,
      });
    }
  }

  const threadDigests = new Map<string, ThreadDigest>();
  for (const [tid, t] of threads) {
    threadDigests.set(tid, {
      id: t.id,
      title: t.title,
      resolved: t.resolved,
      closed_by_user: t.closedByUser,
      anchor: t.anchor,
      messages: t.messages,
      turns: t.turns,
      summaries: t.summaries,
    });
  }

  const activity: PageActivityState = {
    status:
      markedRunning.length > 0
        ? "running"
        : answers.length > 0 || dueOwnTasks.length > 0
          ? "waiting"
          : "idle",
    presence:
      present.session_alive === true
        ? present.listening || present.turn_takes_input
          ? "here"
          : "away"
        : "gone",
    intervention:
      present.live_turn?.state === "terminal"
        ? "terminal"
        : present.session_alive === false
          ? "reclaim"
          : null,
    listening: present.listening,
    answers,
    own_tasks: openOwnTasks,
    workflows: answers,
    running: markedRunning,
  };

  return {
    pageDir,
    title: "",
    revision: latestRevision,
    events,
    presence: present,
    activity,
    answers,
    answersByInput,
    answersLeft,
    turnAnswers,
    dueOwnTasks,
    openOwnTasks,
    markedRunning,
    agentInputIds,
    threads: threadDigests,
    questions: openQuestions,
    workListQuestions: openQuestions.map((q) => ({
      id: q.id,
      kind: "question",
      also: [],
    })),
    memberships,
    within: new Map(),
    eventFacts: (batch) => {
      const map = new Map<string, Readonly<Record<string, unknown>>>();
      for (const e of batch) {
        map.set(e.id, { threads: memberships.get(e.id) ?? [] });
      }
      return map;
    },
    handlingClauses: (batch) => ({
      handling: {},
      events: batch,
    }),
    batchThreads: (batch) => {
      const seen = new Set<string>();
      const out: Array<Readonly<Record<string, unknown>>> = [];
      for (const e of batch) {
        const tid = threadOf.get(e.id);
        if (tid === undefined || seen.has(tid)) continue;
        seen.add(tid);
        const digest = threadDigests.get(tid);
        if (digest !== undefined) {
          out.push({
            id: digest.id,
            title: digest.title,
            resolved: digest.resolved,
            messages: digest.messages,
          });
        }
      }
      return out;
    },
    replyOwed: (threadId) =>
      answers.find((a) => a.thread === threadId && a.answer.kind === "reply")?.answer,
    changesSince: () => [],
    summaryHint: (threadId) => {
      const digest = threadDigests.get(threadId);
      if (digest === undefined || digest.messages.length < 8) return undefined;
      return {
        from: digest.messages[0]!.id,
        through: digest.messages[digest.messages.length - 3]!.id,
      };
    },
    pageSubject: (name) => {
      const tid = threadOf.get(name);
      if (tid !== undefined) return { kind: "thread", id: tid };
      return undefined;
    },
    pagePassagesText: () => Effect.succeed(""),
  };
};

export class PageStatePort extends Context.Service<PageStatePort, PageStateService>()(
  "leaf/server/agents/PageStatePort",
) {
  /** Standalone log-backed `PageStatePort` operating directly over `events.jsonl`. */
  static readonly logLayer: Layer.Layer<
    PageStatePort,
    never,
    FileSystem.FileSystem | Path.Path
  > = Layer.effect(
    PageStatePort,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;

      return PageStatePort.of({
        readWork: (pageDir, events, present) =>
          Effect.succeed(foldLogWorkSnapshot(pageDir, events, present)),
        writeRefusal: () => Effect.undefined,
        renewLayer: () => Effect.undefined,
        pageReadingStamp: (pageDir) =>
          fs.stat(pathService.join(pageDir, EVENTS_FILE)).pipe(
            Effect.map((info) => `${info.size}:${Option.getOrElse(info.mtime, () => 0)}`),
            Effect.catchIf(isAbsentError, () =>
              Effect.fail(
                new PageUnreadableError({
                  pageDir,
                  reason: `${pageDir} has no events log`,
                }),
              ),
            ),
          ),
        activateSource: (_pageDir, txn) => {
          let rev: number | null = null;
          for (const e of txn.events) {
            if (e.kind === "activation" && typeof e["revision"] === "number") {
              rev = Math.max(rev ?? 0, e["revision"]);
            }
          }
          return Effect.succeed({ revision: rev, error: null });
        },
        checkMessageMarkup: (_pageDir, _kind, body, _events, options) => {
          if (body.trim().length === 0) {
            return Effect.fail(new RefusedError({ reason: "message text cannot be empty" }));
          }
          const hasLfWidget = /<lf-[a-z0-9-]+/i.test(body);
          if (options?.ephemeral && hasLfWidget) {
            return Effect.fail(
              new RefusedError({ reason: "ephemeral messages cannot contain Leaf widgets" }),
            );
          }
          const hasAskingWidget = /<lf-(?:options|form|confirm)\b/i.test(body);
          return Effect.succeed({ hasAskingWidget });
        },
        captureAnchor: (_pageDir, _events, target) => {
          const anchor: Record<string, unknown> = {};
          if (target.quote) anchor["quote"] = target.quote;
          if (target.element) anchor["element"] = target.element;
          if (target.part) anchor["part"] = target.part;
          return Effect.succeed({ anchor, findings: [] });
        },
        fixPageSource: () => Effect.undefined,
      });
    }),
  );
}

// ============================================================================
// Port 3: ServerControlPort (Stage 3A live server revive/move/check boundary)
// ============================================================================

export interface ServerControlService {
  readonly revive: (
    pageDir: string,
    harness: HarnessInstance | null,
    options?: { readonly deadline?: Duration.Input | undefined },
  ) => Effect.Effect<string | undefined, RefusedError>;
  readonly moveServer: (
    pageDir: string,
    lock: StartLock,
  ) => Effect.Effect<void, RefusedError>;
  readonly otherServingLeaf: (
    pageDir: string,
  ) => Effect.Effect<{ readonly path?: string | undefined } | undefined>;
  readonly checkAhead: (pageDir: string) => Effect.Effect<void, RefusedError>;
  readonly messageCheck: (
    pageDir: string,
    kind: string,
    markup: string,
  ) => Effect.Effect<void, RefusedError>;
}

export class ServerControlPort extends Context.Service<
  ServerControlPort,
  ServerControlService
>()("leaf/server/agents/ServerControlPort") {
  static readonly noopLayer: Layer.Layer<ServerControlPort> = Layer.succeed(
    ServerControlPort,
    ServerControlPort.of({
      revive: () => Effect.undefined,
      moveServer: () => Effect.void,
      otherServingLeaf: () => Effect.undefined,
      checkAhead: () => Effect.void,
      messageCheck: () => Effect.void,
    }),
  );
}
