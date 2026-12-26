/**
 * Claimant turn, canonical page activity, `WorkState`, work lists, and thread
 * browser summaries.
 *
 * Pure TypeScript using Effect `DateTime` and `Duration` (zero `new Date()`,
 * zero `Date.now()`, zero global caches or hidden I/O).
 */
import { DateTime, Duration, Option, Predicate } from "effect";
import type {
  ServedCompactActivity,
  ServedStallReason,
  ServedSubject,
  ServedWorkKind,
  ServedWorkListRow,
  ServedWorkReason,
  ServedWorkflow,
  ServedWorkflowLine,
  ServedWorkflowState,
} from "../../browser/types/contract";
import type { SourceReading } from "../source/reading";
import { EMPTY_COMPOSED_REGISTRY } from "../source/registry";
import {
  type EventRecord,
  type FoldedMessage,
  acknowledged,
  getOrInsert,
} from "./events";
import { type DescribedElement, aboutElement, threadElement } from "./facts";
import { answeredInWords, discussedBy, threadTopics } from "./questions";
import {
  STRANDED,
  type StandingState,
  type WorkRecord,
  compareTuples,
  isOpen,
  isTask,
  leading,
  strength,
} from "./standing";
import {
  type AnswerAddress,
  type OwnTaskRecord,
  type TaskSubject,
  type UpdateTaskRecord,
  type WorkflowEvidence,
  type WorkflowStartEntry,
  WorkReading,
  answerAddress,
  answerRef,
  goalLeads,
  lastStart,
  pageWork,
  waitsOnStep,
} from "./tasks-workflows";
import {
  type FoldedThread,
  isReactionChip,
  progressCompletions,
  spokenMessages,
  updatesToAnswer,
} from "./threads";

export type { ServedWorkflow };

// ============================================================================
// Pure RFC 3339 moment math via Effect `DateTime` & `Duration`
// ============================================================================

const WORKING_GRACE = Duration.minutes(15);
const PICKUP_GRACE = Duration.minutes(2);
const ZERO_GRACE = Duration.zero;
export const WORKING = "working";
export const TERMINAL = "terminal";
export const BACKGROUND_DETAIL = "in the background";

const AWARE_ISO_RE = /(?:[Zz]|[+-]\d{2}:\d{2})$/;

export const parseMoment = (
  value: string | null | undefined,
): DateTime.DateTime | null => {
  if (!Predicate.isString(value) || !AWARE_ISO_RE.test(value)) return null;
  const zoned = DateTime.makeZonedFromString(value);
  if (Option.isSome(zoned)) return zoned.value;
  return Option.getOrNull(DateTime.make(value));
};

export const formatMomentIso = (moment: DateTime.DateTime): string =>
  DateTime.isZoned(moment)
    ? DateTime.formatIsoOffset(moment)
    : DateTime.formatIso(moment);

const latestMoment = (
  moments: ReadonlyArray<DateTime.DateTime | null | undefined>,
): DateTime.DateTime | null => {
  const valid = moments.filter((m): m is DateTime.DateTime => m != null);
  return valid.length > 0 ? valid.reduce((a, b) => DateTime.max(a, b)) : null;
};

const earliestMoment = (
  moments: ReadonlyArray<DateTime.DateTime>,
): DateTime.DateTime | null =>
  moments.length > 0 ? moments.reduce((a, b) => DateTime.min(a, b)) : null;

const isQuiet = (
  ts: string | null | undefined,
  now: DateTime.DateTime,
  grace: Duration.Duration,
): boolean => {
  const written = parseMoment(ts);
  return (
    written !== null &&
    DateTime.isGreaterThanOrEqualTo(now, DateTime.addDuration(written, grace))
  );
};

// ============================================================================
// Session phase helpers
// ============================================================================

type SessionPhase = "unstarted" | "open" | "closed" | "ended";

type SessionPhaseTurn =
  | { readonly kind: "unstarted" }
  | { readonly kind: "open"; readonly id: string }
  | { readonly kind: "closed"; readonly id: string | null };

/**
 * Either a decoded `SessionLifecycle` (`endedAt` + discriminated `turn`) or a
 * flat presence/wire record (`ended` / `turn_closed` / `turn` id).
 */
type SessionPhaseRecord =
  | {
      readonly endedAt: unknown;
      readonly turn: SessionPhaseTurn;
      readonly [key: string]: unknown;
    }
  | {
      readonly ended?: unknown;
      readonly turn_closed?: unknown;
      readonly turn?: string | null | undefined;
      readonly [key: string]: unknown;
    };

export interface PresenceReading {
  readonly session_alive: boolean | null;
  readonly listening: boolean;
  readonly turn_takes_input: boolean;
  readonly input_wakes: boolean;
  readonly claim_session?: string | null;
  readonly claimed_at?: string | null;
  readonly session_began?: string | null;
  readonly turn?: string | null;
  readonly turn_opened?: string | null;
  readonly turn_closed?: string | null;
  readonly ended?: string | null;
  readonly handover: Readonly<{ readonly ts?: string }>;
  readonly unanswered_wake: string | null;
  readonly live_turn?: Readonly<{
    readonly state: string | null;
    readonly since: string | null;
  }> | null;
  readonly cursor?: number;
  readonly [key: string]: unknown;
}

const isStructuredSessionRecord = (
  record: SessionPhaseRecord,
): record is { readonly endedAt: unknown; readonly turn: SessionPhaseTurn } =>
  "endedAt" in record && Predicate.isObject(record.turn);

const sessionTurnId = (record: SessionPhaseRecord): string | null =>
  isStructuredSessionRecord(record)
    ? record.turn.kind === "unstarted"
      ? null
      : record.turn.id
    : (record.turn ?? null);

/** Pure phase reading for a `SessionLifecycle` or flat presence/wire record. */
export const sessionPhase = (
  record: SessionPhaseRecord | null | undefined,
): SessionPhase | null => {
  if (record === null || record === undefined) return null;
  if (isStructuredSessionRecord(record)) {
    if (record.endedAt !== null && record.endedAt !== undefined) return "ended";
    return record.turn.kind;
  }
  if (record.ended !== undefined && record.ended !== null) return "ended";
  if (record.turn_closed !== undefined && record.turn_closed !== null) {
    return "closed";
  }
  if (record.turn !== undefined && record.turn !== null && record.turn.length > 0) {
    return "open";
  }
  return "unstarted";
};

/** Whether `record` is live with an open turn (and matches `turnId` if provided). */
export const isTurnOpen = (
  record: SessionPhaseRecord | null | undefined,
  turnId?: string | null,
): boolean =>
  record !== null &&
  record !== undefined &&
  sessionPhase(record) === "open" &&
  (turnId === undefined || turnId === null || sessionTurnId(record) === turnId);

/** Whether `record`'s latest turn is closed (and matches `turnId` if provided). */
export const isTurnClosed = (
  record: SessionPhaseRecord | null | undefined,
  turnId?: string | null,
): boolean =>
  record !== null &&
  record !== undefined &&
  (isStructuredSessionRecord(record)
    ? record.turn.kind === "closed"
    : record.turn_closed !== undefined && record.turn_closed !== null) &&
  (turnId === undefined || turnId === null || sessionTurnId(record) === turnId);

// ============================================================================
// Activity
// ============================================================================

export interface Turn {
  readonly running: boolean;
  readonly ended: DateTime.DateTime | null;
  readonly renewed: DateTime.DateTime | null;
  readonly step: ServedWorkKind | null;
  readonly step_since: DateTime.DateTime | null;
}

export type ServedAnswer = ServedWorkflow & {
  readonly task: string;
  readonly queued: boolean;
  readonly handling: boolean;
  readonly answer: AnswerAddress;
};

export type CanonicalActivity = ServedCompactActivity & {
  readonly detail_source: {
    readonly event_id: string;
    readonly item: string;
  } | null;
  readonly workflows: ReadonlyArray<ServedWorkflow>;
  readonly own_tasks: ReadonlyArray<OwnTaskRecord>;
  readonly records: ReadonlyArray<UpdateTaskRecord>;
  readonly answers: ReadonlyArray<ServedAnswer>;
};

export const handover = (
  events: ReadonlyArray<EventRecord>,
): Readonly<{ readonly ts?: string }> => {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.kind === "handover") return { ts: event.ts };
  }
  return {};
};

const replyCommand = (
  answer: AnswerAddress & { readonly kind: "reply" },
  pageDir: string,
  mayReceive: boolean,
): string => {
  if (answer.ref !== undefined) return `\`leaf thread reply ${answer.ref}\``;
  const claim = mayReceive
    ? ""
    : ` (\`leaf page claim ${pageDir}\` first, since this session does not hold the page)`;
  return (
    "`leaf thread reply <answer.ref>` with the `answer.ref` that " +
    `\`leaf wait ${pageDir}\` delivers for ${answer.responds}${claim}`
  );
};

export const answerCommand = (
  answer: AnswerAddress,
  pageDir: string,
  mayReceive: boolean,
): string =>
  answer.kind === "reply"
    ? replyCommand(answer, pageDir, mayReceive)
    : `\`leaf task status ${pageDir} ${answer.action} done\``;

export const startHolds = (
  start: Readonly<{ readonly ts: string; readonly turn?: string | null }>,
  present: PresenceReading,
): boolean => {
  if (present.session_alive !== true) return false;
  if (
    present.turn !== undefined &&
    present.turn !== null &&
    start.turn === present.turn
  ) {
    return true;
  }
  const began = parseMoment(present.session_began);
  const startTs = parseMoment(start.ts);
  return (
    began !== null && startTs !== null && DateTime.isLessThanOrEqualTo(began, startTs)
  );
};

/**
 * The start of the claimant's session that holds this update now: one written since the
 * update was first handed toward the session.
 */
export const holdingStart = (
  owed: ServedAnswer,
  present: PresenceReading,
): WorkflowStartEntry | undefined =>
  owed.started_by.find(
    (start) =>
      start.session === present.claim_session &&
      start.seq >= (owed.handed_seq ?? owed.seq) &&
      startHolds(start, present),
  );

/** Answers owed whose updates the cursor has passed and no harness queue holds. */
export const blockingAnswers = (work: WorkState): ReadonlyArray<ServedAnswer> => {
  const cursor = acknowledged(work.durable.events);
  return work.answers.filter((item) => item.seq <= cursor && !item.queued);
};

/** Blocking answers owed that hold the claimant's turn open (no active start holds them). */
export const turnAnswers = (work: WorkState): ReadonlyArray<ServedAnswer> =>
  blockingAnswers(work).filter(
    (item) => holdingStart(item, work.presence) === undefined,
  );

/** Open own tasks that are waiting or stalled and not delegated to a step. */
export const dueOwnTasks = (work: WorkState): ReadonlyArray<OwnTaskRecord> =>
  work.activity.own_tasks.filter(
    (task) =>
      (task.state === "waiting" || task.state === "stalled") && !waitsOnStep(task),
  );

export const claimantTurn = (
  present: PresenceReading,
  events: ReadonlyArray<EventRecord>,
  now: DateTime.DateTime,
): Turn => {
  const opened = parseMoment(present.turn_opened);
  const closed = parseMoment(present.turn_closed);
  if (present.session_alive !== true) {
    return {
      running: false,
      ended: closed,
      renewed: null,
      step: null,
      step_since: null,
    };
  }
  const live = present.live_turn ?? { state: null, since: null };
  const said = live.state;
  const since = parseMoment(live.since);
  const newest = latestMoment([opened, closed, since]);
  let step: ServedWorkKind | null = null;
  let stepSince: DateTime.DateTime | null = null;
  if (said === "busy") {
    step = WORKING;
    stepSince = newest;
  } else if (
    said === TERMINAL &&
    since !== null &&
    newest !== null &&
    DateTime.toEpochMillis(since) === DateTime.toEpochMillis(newest)
  ) {
    step = TERMINAL;
    stepSince = since;
  }

  if (!isTurnOpen(present) || opened === null) {
    return {
      running: false,
      ended: closed,
      renewed: null,
      step,
      step_since: stepSince,
    };
  }
  if (step === TERMINAL) {
    return { running: true, ended: null, renewed: null, step, step_since: stepSince };
  }
  if (
    said === "idle" &&
    since !== null &&
    DateTime.isGreaterThanOrEqualTo(since, opened)
  ) {
    return {
      running: false,
      ended: since,
      renewed: null,
      step: null,
      step_since: null,
    };
  }
  const renewed = latestMoment([
    opened,
    parseMoment(present.handover.ts),
    parseMoment(lastStart(events, present.claim_session)),
  ])!;
  return {
    running: DateTime.isLessThan(now, DateTime.addDuration(renewed, WORKING_GRACE)),
    ended: null,
    renewed,
    step,
    step_since: step !== null ? opened : null,
  };
};

export const takesInput = (present: PresenceReading, turn: Turn): boolean =>
  present.listening || (turn.running && present.turn_takes_input);

export const nudgeDue = (present: PresenceReading, turn: Turn): boolean =>
  turn.ended !== null && !takesInput(present, turn);

export const sourceHandedOver = (
  present: PresenceReading,
  turn: Turn,
  savedNs: bigint,
): boolean => {
  if (!turn.running) return true;
  const declared = parseMoment(present.handover.ts);
  if (declared === null) return false;
  return DateTime.toEpochMillis(declared) >= Number(savedNs / 1_000_000n);
};

const startLapse = (
  start: Readonly<{
    readonly ts: string;
    readonly session?: unknown;
    readonly turn?: unknown;
  }>,
  present: PresenceReading,
  now: DateTime.DateTime,
): "stopped" | "quiet" | null => {
  const startSession = Predicate.isString(start.session) ? start.session : null;
  if (startSession !== null && startSession === (present.claim_session ?? null)) {
    return startHolds(
      { ts: start.ts, turn: Predicate.isString(start.turn) ? start.turn : null },
      present,
    )
      ? null
      : "stopped";
  }
  const written = parseMoment(start.ts);
  const taken = parseMoment(present.claimed_at);
  if (written !== null && taken !== null && DateTime.isLessThan(written, taken)) {
    return "stopped";
  }
  return isQuiet(start.ts, now, WORKING_GRACE) ? "quiet" : null;
};

type MutableWorkflowBase = ServedWorkflowLine & {
  id: string;
  input: string;
  message: string | null;
  seq: number;
  coordinate: ReadonlyArray<string>;
  task: string | null;
  ts: string | null;
  delivery_seq: number | null;
  delivery_session: string | null;
  delivery_turn: string | null;
  handed_seq: number | null;
  agent: string | null;
  session: string | null;
  failure: { readonly id: string; readonly attempt: string | null } | null;
  started_by: ReadonlyArray<WorkflowStartEntry>;
  state: ServedWorkflowState;
  reason: ServedWorkReason;
  taken_in: boolean;
  thread: string | null;
  queued: boolean;
  handling: boolean;
};

type MutableWorkflowItem =
  | (MutableWorkflowBase & {
      revision: number;
      subject: { readonly kind: "widget"; readonly id: string };
    })
  | (MutableWorkflowBase & {
      revision: number | null;
      subject: { readonly kind: "thread"; readonly id: string };
    });

interface StartInfo {
  readonly id: string;
  readonly item: string;
  readonly text: string;
  readonly seq: number;
  readonly ts: string;
  readonly session: string | null;
  readonly turn: string | null;
}

const toStartInfo = (start: {
  readonly id: string;
  readonly item: string;
  readonly text: string;
  readonly seq: number;
  readonly ts: string;
  readonly session?: string | null | undefined;
  readonly turn?: string | null | undefined;
}): StartInfo => ({
  id: start.id,
  item: start.item,
  text: start.text,
  seq: start.seq,
  ts: start.ts,
  session: start.session ?? null,
  turn: start.turn ?? null,
});

const standWorkflows = (
  evidence: ReadonlyArray<WorkflowEvidence>,
  present: PresenceReading,
  now: DateTime.DateTime,
  options: {
    readonly held: boolean;
    readonly turn: Turn;
    readonly owed: ReadonlySet<string>;
    readonly onIt: ReadonlyMap<string, string>;
  },
): readonly [
  Array<MutableWorkflowItem>,
  Map<string, StartInfo>,
  Array<string | null>,
] => {
  const { held, turn, owed, onIt } = options;
  const result: Array<MutableWorkflowItem> = [];
  const starts = new Map<string, StartInfo>();
  const sent: Array<string | null> = [];
  const left: Array<MutableWorkflowItem> = [];

  for (const raw of evidence) {
    const {
      start,
      pickup,
      handed_back,
      subject: rawSubject,
      revision: rawRevision,
      detail: rawDetail,
      detail_seq: rawDetailSeq,
      ...rest
    } = raw;
    let state: ServedWorkflowState = "waiting";
    let reason: ServedWorkReason = null;
    let takenIn = pickup === "opened";
    let handling = false;
    let ts = rest.ts;
    let line: ServedWorkflowLine =
      rawDetail !== null
        ? { detail: rawDetail, detail_seq: rawDetailSeq }
        : { detail: null, detail_seq: null };
    let agent = rest.agent;
    let session = rest.session;

    if (handed_back) {
      state = "waiting";
      reason = "handed_back";
      takenIn = true;
    } else if (start !== null && held) {
      const info = toStartInfo(start);
      ts = info.ts;
      takenIn = true;
      reason = startLapse(info, present, now);
      if (reason === null) {
        state = "running";
        starts.set(rest.id, info);
      } else {
        state = "stalled";
      }
    } else {
      if (start !== null) {
        line = { detail: null, detail_seq: null };
        agent = null;
        session = null;
      }
      if (pickup === "opened") {
        const inTurn =
          rest.delivery_session === (present.claim_session ?? null) &&
          rest.delivery_turn === (present.turn ?? null);
        handling = inTurn && turn.running;
        if (!handling && rest.task !== null && owed.has(rest.task)) {
          state = "stalled";
          reason = inTurn && turn.ended !== null ? "stopped" : "quiet";
        }
      } else if (pickup === null) {
        sent.push(ts);
        if (isQuiet(ts, now, PICKUP_GRACE)) {
          state = "stalled";
          reason = "undelivered";
        }
      }
      const onItTs = onIt.get(rest.input);
      if (state === "waiting" && onItTs !== undefined) {
        state = "running";
        ts = onItTs;
      }
    }

    const common = {
      ...rest,
      ...line,
      ts,
      agent,
      session,
      state,
      reason,
      taken_in: takenIn,
      thread: null,
      queued: pickup === "queued" && !(start !== null && held),
      handling,
    };
    const item: MutableWorkflowItem =
      rawSubject.kind === "widget"
        ? { ...common, subject: rawSubject, revision: rawRevision as number }
        : { ...common, subject: rawSubject, revision: rawRevision };
    if (
      !handed_back &&
      !(start !== null && held) &&
      pickup === "opened" &&
      !handling &&
      rest.task !== null &&
      owed.has(rest.task)
    ) {
      left.push(item);
    }
    result.push(item);
  }

  const covered = new Set<string>();
  for (const item of result) {
    if (starts.has(item.id) && item.task !== null) covered.add(item.task);
  }
  for (const item of left) {
    if (item.task !== null && covered.has(item.task)) {
      item.state = "waiting";
      item.reason = null;
    }
  }
  return [result, starts, sent];
};

const standOwnTasks = (
  ownTasks: ReadonlyArray<OwnTaskRecord>,
  present: PresenceReading,
  now: DateTime.DateTime,
  held: boolean,
): readonly [
  Array<
    OwnTaskRecord & {
      state: StandingState;
      reason: ServedWorkReason;
      leading: string | null;
    }
  >,
  Map<string, StartInfo>,
] => {
  const result: Array<
    OwnTaskRecord & {
      state: StandingState;
      reason: ServedWorkReason;
      start: OwnTaskRecord["start"];
      leading: string | null;
    }
  > = [];
  const starts = new Map<string, StartInfo>();
  for (const raw of ownTasks) {
    const task = { ...raw };
    if (task.start !== null && held) {
      const info = toStartInfo(task.start);
      const reason = startLapse(info, present, now);
      if (reason === null) {
        task.state = "running";
        task.reason = null;
        starts.set(task.id, info);
      } else {
        task.state = "stalled";
        task.reason = reason;
      }
    } else {
      task.start = null;
    }
    result.push(task);
  }
  return [result, starts];
};

const standRecords = (
  updates: ReadonlyArray<UpdateTaskRecord>,
  workflows: ReadonlyArray<ServedWorkflow>,
): Array<UpdateTaskRecord> => {
  const serving = new Map<string, Array<ServedWorkflow>>();
  for (const item of workflows) {
    if (item.task !== null) getOrInsert(serving, item.task, () => []).push(item);
  }
  return updates.map((record) => {
    const held = serving.get(record.id);
    if (record.state !== "ended" && held !== undefined && held.length > 0) {
      let strongest = held[0]!;
      let strongestKey = [...strength(strongest), strongest.seq];
      for (let i = 1; i < held.length; i++) {
        const candidate = held[i]!;
        const key = [...strength(candidate), candidate.seq];
        if (compareTuples(key, strongestKey) > 0) {
          strongest = candidate;
          strongestKey = key;
        }
      }
      return {
        ...record,
        state: strongest.state,
        reason: strongest.reason,
        taken_in: strongest.taken_in,
        workflow: strongest.id,
      };
    }
    return { ...record };
  });
};

export const canonicalActivity = (
  pageDir: string,
  present: PresenceReading,
  work: WorkReading,
  now: DateTime.DateTime,
  turn: Turn,
  onIt: ReadonlyMap<string, string>,
): CanonicalActivity => {
  const handed = present.handover;
  const updates = work.updates.all;
  const owing = new Map<string, UpdateTaskRecord>();
  const owed = new Set<string>();
  for (const record of updates) {
    if (record.next_actor === "agent") {
      owing.set(record.source.id, record);
      owed.add(record.id);
    }
  }
  const unheld =
    present.session_alive === false ||
    (present.session_alive === null && !present.listening);
  const held = !unheld;

  const [mutableWorkflows, starts, sent] = standWorkflows(
    work.workflows,
    present,
    now,
    { held, turn, owed, onIt },
  );
  const [ownTasks, ownStarts] = standOwnTasks(
    work.log.openOwnTasks,
    present,
    now,
    held,
  );

  const owner = present.claim_session ?? null;
  const handedOverInputs = new Set<string>();
  for (const item of work.workflows) {
    if (item.pickup !== null && item.delivery_session === owner) {
      handedOverInputs.add(item.input);
    }
  }

  const owedAnswer = (item: MutableWorkflowItem): AnswerAddress => {
    const address = answerAddress(owing.get(item.input)!);
    return handedOverInputs.has(item.input)
      ? { ...address, ref: answerRef(pageDir, item.input, owner) }
      : address;
  };

  const inHandStarts = new Map<string, StartInfo>([...starts, ...ownStarts]);

  if (turn.step === TERMINAL) {
    for (const item of [...mutableWorkflows, ...ownTasks]) {
      const start = inHandStarts.get(item.id);
      if (
        start !== undefined &&
        start.session === (present.claim_session ?? null) &&
        start.turn === (present.turn ?? null)
      ) {
        item.reason = TERMINAL;
      }
    }
    for (const item of mutableWorkflows) {
      if (
        item.reason === "undelivered" ||
        (item.state === "waiting" && item.reason === null)
      ) {
        item.state = "waiting";
        item.reason = TERMINAL;
      }
    }
  }

  const leads = goalLeads(work.steps, [...ownTasks, ...work.questions.all]);
  for (const task of ownTasks) task.leading = leads.get(task.id) ?? null;

  const deadlines: Array<DateTime.DateTime> = [];
  const addDeadline = (
    moment: DateTime.DateTime | null,
    grace: Duration.Duration,
  ): void => {
    if (moment === null) return;
    const at = DateTime.addDuration(moment, grace);
    if (DateTime.isGreaterThan(at, now)) deadlines.push(at);
  };
  addDeadline(turn.renewed, WORKING_GRACE);
  for (const ts of sent) addDeadline(parseMoment(ts), PICKUP_GRACE);
  for (const start of inHandStarts.values()) {
    if (start.session !== (present.claim_session ?? null)) {
      addDeadline(parseMoment(start.ts), WORKING_GRACE);
    }
  }

  const answers = mutableWorkflows.filter((item) => owing.has(item.input));
  const handling = answers.filter((item) => item.handling);
  const stranded = answers.filter(
    (item) =>
      item.state === "stalled" && item.reason !== null && STRANDED.has(item.reason),
  );

  const woken = parseMoment(present.unanswered_wake);
  const missed =
    woken !== null &&
    answers.some((item) => !item.taken_in && isQuiet(item.ts, woken, ZERO_GRACE));
  const takingInput =
    !missed &&
    (takesInput(present, turn) || (nudgeDue(present, turn) && present.input_wakes));
  const presence: "here" | "away" | "gone" = unheld
    ? "gone"
    : takingInput
      ? "here"
      : "away";
  const attended = presence === "here" || presence === "away";
  const silent = turn.renewed !== null && !turn.running;
  const left = answers.filter(
    (item) =>
      item.state === "stalled" &&
      (item.reason === "quiet" ? silent : presence !== "here"),
  );

  let state: "running" | "stalled" | "waiting" | "idle";
  let reason: ServedStallReason | null = null;
  let detail = "";
  let detailSource: { readonly event_id: string; readonly item: string } | null = null;
  let ts: string | null = handed.ts ?? null;

  if (attended && inHandStarts.size > 0) {
    let newestStart: StartInfo | null = null;
    for (const s of inHandStarts.values()) {
      if (newestStart === null || s.seq > newestStart.seq) newestStart = s;
    }
    state = "running";
    detail = newestStart!.text;
    ts = newestStart!.ts;
    detailSource = { event_id: newestStart!.id, item: newestStart!.item };
  } else if (attended && turn.step !== null) {
    state = "running";
    ts = turn.step_since !== null ? formatMomentIso(turn.step_since) : null;
  } else if (attended && handling.length > 0) {
    let latest = handling[0]!;
    for (let i = 1; i < handling.length; i++) {
      if ((handling[i]!.delivery_seq ?? 0) > (latest.delivery_seq ?? 0)) {
        latest = handling[i]!;
      }
    }
    state = "running";
    ts = latest.ts;
  } else if (left.length > 0) {
    let strongestLeft = left[0]!;
    for (let i = 1; i < left.length; i++) {
      if (compareTuples(strength(left[i]!), strength(strongestLeft)) > 0) {
        strongestLeft = left[i]!;
      }
    }
    state = "stalled";
    reason = strongestLeft.reason as ServedStallReason;
    const seen = latestMoment([parseMoment(ts), turn.ended ?? turn.renewed]);
    ts = seen !== null ? formatMomentIso(seen) : null;
  } else if (
    answers.length > 0 ||
    ownTasks.some((task) => task.state !== "later" && !waitsOnStep(task))
  ) {
    state = "waiting";
  } else {
    state = "idle";
  }

  const background =
    turn.step === WORKING &&
    turn.step_since !== null &&
    turn.ended !== null &&
    DateTime.toEpochMillis(turn.step_since) === DateTime.toEpochMillis(turn.ended);

  const servedAnswers: Array<ServedAnswer> = answers.map((item) => ({
    ...item,
    task: owing.get(item.input)!.id,
    answer: owedAnswer(item),
  }));

  const counts = { running: 0, waiting: 0, stalled: 0, undelivered: 0 };
  for (const item of answers) {
    const bucket =
      !item.taken_in && item.state !== "running" ? "undelivered" : item.state;
    if (bucket === "running") counts.running++;
    else if (bucket === "waiting") counts.waiting++;
    else if (bucket === "stalled") counts.stalled++;
    else if (bucket === "undelivered") counts.undelivered++;
  }

  const servedWorkflowsList: Array<ServedWorkflow> = mutableWorkflows.map(
    ({ queued: _q, handling: _h, ...wf }) => wf,
  );
  const nextTransition = earliestMoment(deadlines);
  const shared = {
    detail,
    detail_source: detailSource,
    counts,
    ts,
    next_transition_at:
      nextTransition !== null ? formatMomentIso(nextTransition) : null,
    workflows: servedWorkflowsList,
    own_tasks: ownTasks,
    records: standRecords(updates, servedWorkflowsList),
    answers: servedAnswers,
  };

  if (state === "running" && (presence === "here" || presence === "away")) {
    return {
      ...shared,
      presence,
      state: "running",
      reason: null,
      intervention: turn.step === TERMINAL ? "terminal" : null,
      observed: background ? BACKGROUND_DETAIL : "",
      observed_kind: turn.step,
    };
  }
  if (state === "stalled" && reason !== null) {
    return {
      ...shared,
      presence,
      state: "stalled",
      reason,
      intervention:
        presence === "away" && stranded.length > 0
          ? "nudge"
          : presence === "gone" && answers.length > 0
            ? "reclaim"
            : null,
      observed: "",
      observed_kind: null,
    };
  }
  if (state === "waiting") {
    return {
      ...shared,
      presence,
      state: "waiting",
      reason: null,
      intervention: presence === "gone" && answers.length > 0 ? "reclaim" : null,
      observed: "",
      observed_kind: null,
    };
  }
  return {
    ...shared,
    presence,
    state: "idle",
    reason: null,
    intervention: null,
    observed: "",
    observed_kind: null,
  };
};

// ============================================================================
// WorkState
// ============================================================================

export const lined = (
  threads: ReadonlyMap<string, FoldedThread>,
): Map<string, string> => {
  const found = new Map<string, string>();
  for (const thread of threads.values()) {
    const owed = updatesToAnswer(thread);
    if (owed.length === 0) continue;
    let working: FoldedMessage | null = null;
    for (const message of thread.msgs) {
      if (
        message.author === "agent" &&
        message.ephemeral &&
        message.withdrawn === undefined
      ) {
        if (working === null || message.seq > working.seq) working = message;
      }
    }
    if (working !== null) {
      for (const turn of owed) {
        if (turn.seq < working.seq) found.set(turn.id, working.ts);
      }
    }
  }
  return found;
};

export const servedWorkflows = (
  workflows: ReadonlyArray<ServedWorkflow>,
  subjectThread: (subject: TaskSubject) => string | null,
  records: Readonly<{ readonly all: ReadonlyArray<UpdateTaskRecord> }>,
): Array<ServedWorkflow> => {
  const byId = new Map<string, UpdateTaskRecord>();
  for (const record of records.all) byId.set(record.id, record);
  const enriched = workflows.map((workflow) => ({
    ...workflow,
    thread: subjectThread(workflow.subject),
  }));
  const orderKey = (workflow: ServedWorkflow): ReadonlyArray<number> => {
    const record = workflow.task !== null ? byId.get(workflow.task) : undefined;
    const [stateRank, takenIn] = strength(workflow);
    return [
      record !== undefined && record.next_actor === "user" ? 1 : 0,
      stateRank,
      takenIn,
      workflow.seq,
    ];
  };
  return enriched.sort((a, b) => compareTuples(orderKey(b), orderKey(a)));
};

export class WorkState {
  readonly durable: WorkReading;
  readonly activity: CanonicalActivity;
  readonly workflows: ReadonlyArray<ServedWorkflow>;
  readonly tasks: ReadonlyArray<UpdateTaskRecord | OwnTaskRecord>;
  readonly presence: PresenceReading;
  readonly turn: Turn;

  constructor(params: {
    readonly durable: WorkReading;
    readonly activity: CanonicalActivity;
    readonly workflows: ReadonlyArray<ServedWorkflow>;
    readonly tasks: ReadonlyArray<UpdateTaskRecord | OwnTaskRecord>;
    readonly presence: PresenceReading;
    readonly turn: Turn;
  }) {
    this.durable = params.durable;
    this.activity = params.activity;
    this.workflows = params.workflows;
    this.tasks = params.tasks;
    this.presence = params.presence;
    this.turn = params.turn;
  }

  get answers(): ReadonlyArray<ServedAnswer> {
    return this.activity.answers;
  }

  get answerByInput(): Map<string, AnswerAddress> {
    const out = new Map<string, AnswerAddress>();
    for (const item of this.answers) out.set(item.input, item.answer);
    return out;
  }

  replyOwed(thread: string): (AnswerAddress & { readonly kind: "reply" }) | null {
    const names = this.durable.thread.threadByName;
    for (const item of this.answers) {
      if (item.answer.kind === "reply" && names.get(item.answer.parent) === thread) {
        return item.answer;
      }
    }
    return null;
  }
}

export const workState = (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  source: SourceReading | null,
  revision: number | null,
  present: PresenceReading,
  nowIso: string,
): WorkState => {
  const durable =
    source !== null && revision !== null
      ? pageWork(events, source, revision)
      : new WorkReading(events, EMPTY_COMPOSED_REGISTRY);
  const moment = parseMoment(nowIso);
  if (moment === null) {
    throw new Error(`Invalid RFC 3339 timestamp: ${nowIso}`);
  }
  const turn = claimantTurn(present, events, moment);
  const activity = canonicalActivity(
    pageDir,
    present,
    durable,
    moment,
    turn,
    source !== null && present.session_alive === true
      ? lined(durable.threads)
      : new Map(),
  );
  const workflows =
    source !== null
      ? servedWorkflows(
          activity.workflows,
          (subject) => durable.thread.subjectThread(subject),
          durable.updates,
        )
      : activity.workflows;

  const stood = new Map<string, OwnTaskRecord>();
  for (const task of activity.own_tasks) stood.set(task.id, task);
  const ownTasks: Array<OwnTaskRecord> = durable.log.ownTasks.map((task) => ({
    ...(stood.get(task.id) ?? { ...task, leading: null }),
    steps: durable.steps.get(task.id) ?? [],
    ...(source !== null
      ? { thread: durable.thread.subjectThread(task.source.subject) }
      : {}),
  }));

  return new WorkState({
    durable,
    activity,
    workflows,
    tasks: [...activity.records, ...ownTasks],
    presence: present,
    turn,
  });
};

// ============================================================================
// Work lists
// ============================================================================

export interface WorkLists {
  readonly questions: ReadonlyArray<ServedWorkListRow>;
  readonly tasks: ReadonlyArray<ServedWorkListRow>;
  readonly done: ReadonlyArray<ServedWorkListRow>;
}

const rowSubject = (record: WorkRecord): ServedSubject => {
  const source = record.source;
  if (isTask(record)) return source.subject ?? { kind: "page" };
  if (source.kind === "message" && record.thread !== null) {
    return { kind: "thread", id: record.thread };
  }
  if (source.kind === "widget") return { kind: "widget", id: source.id };
  return { kind: "page" };
};

type MutableWorkListRow =
  | {
      kind: "question";
      id: string;
      owner: "user";
      subject: ServedSubject;
      thread: string | null;
      also: Array<string>;
    }
  | {
      kind: "task";
      id: string;
      owner: "user" | "agent";
      subject: ServedSubject;
      thread: string | null;
      also: Array<string>;
    };

const makeRecordRow = (
  record: WorkRecord,
  owner: "user" | "agent",
): MutableWorkListRow =>
  isTask(record)
    ? {
        kind: "task",
        id: record.id,
        owner,
        subject: rowSubject(record),
        thread: record.thread,
        also: [],
      }
    : {
        kind: "question",
        id: record.id,
        owner: "user",
        subject: rowSubject(record),
        thread: record.thread,
        also: [],
      };

const endedAt = (record: WorkRecord): string | null => {
  const container = (record.end ?? record.answer) as Readonly<
    Record<string, unknown>
  > | null;
  const event = Predicate.isObject(container?.["event"])
    ? (container!["event"] as Record<string, unknown>)
    : null;
  return Predicate.isString(event?.["ts"]) ? event["ts"] : null;
};

export const rowList = (record: WorkRecord): "done" | "questions" | "tasks" | null => {
  if (!isOpen(record)) return "done";
  if (record.next_actor === "user") return "questions";
  if (record.next_actor === "agent" && isTask(record) && !waitsOnStep(record)) {
    return "tasks";
  }
  return null;
};

const questionRows = (
  records: ReadonlyArray<WorkRecord>,
  threads: ReadonlyMap<string, FoldedThread>,
  within: ReadonlyMap<string, ReadonlyArray<string>>,
): Array<ServedWorkListRow> => {
  const users = records
    .filter((record) => rowList(record) === "questions")
    .sort((a, b) => (isTask(a) ? 1 : 0) - (isTask(b) ? 1 : 0));

  const rows: Array<MutableWorkListRow> = [];
  const inThread = new Map<string, MutableWorkListRow>();

  for (const record of users) {
    const thread = record.thread;
    if (thread !== null && answeredInWords(record)) {
      const existing = inThread.get(thread);
      if (existing !== undefined) {
        existing.also.push(record.id);
        continue;
      }
      const row = makeRecordRow(record, "user");
      inThread.set(thread, row);
      rows.push(row);
    } else {
      rows.push(makeRecordRow(record, "user"));
    }
  }

  const pageQuestions = records.filter(
    (record) => record.thread === null && record.source.kind === "widget",
  );
  const asks = new Map<string, MutableWorkListRow>();
  for (const row of rows) {
    if (row.kind === "question" && row.thread === null) asks.set(row.id, row);
  }

  const subsetThreads = new Map<string, FoldedThread>();
  for (const key of inThread.keys()) {
    const t = threads.get(key);
    if (t !== undefined) subsetThreads.set(key, t);
  }
  const topics = threadTopics(subsetThreads, discussedBy(pageQuestions, within));

  const removed = new Set<MutableWorkListRow>();
  for (const [identity, row] of inThread) {
    let joined: MutableWorkListRow | undefined;
    for (const record of topics.get(identity) ?? []) {
      const target = asks.get(record.id);
      if (target !== undefined) {
        joined = target;
        break;
      }
    }
    if (joined !== undefined) {
      joined.also.push(row.id, ...row.also);
      removed.add(row);
    }
  }
  return rows.filter((row) => !removed.has(row));
};

export const workLists = (
  workflows: ReadonlyArray<Readonly<{ readonly task: string | null }>>,
  records: ReadonlyArray<WorkRecord>,
  threads: ReadonlyMap<string, FoldedThread>,
  within: ReadonlyMap<string, ReadonlyArray<string>>,
): WorkLists => {
  const questions = questionRows(records, threads, within);
  const agents = records.filter((record) => rowList(record) === "tasks");
  const owing = new Map<string, WorkRecord>();
  for (const record of agents) {
    if (record.source.kind === "update") owing.set(record.id, record);
  }
  const servedOrder: Array<string> = [];
  const seenServed = new Set<string>();
  for (const workflow of workflows) {
    if (
      workflow.task !== null &&
      owing.has(workflow.task) &&
      !seenServed.has(workflow.task)
    ) {
      seenServed.add(workflow.task);
      servedOrder.push(workflow.task);
    }
  }

  const tasks: Array<ServedWorkListRow> = servedOrder.map((id) =>
    makeRecordRow(owing.get(id)!, "agent"),
  );
  for (const record of agents) {
    if (record.source.kind === "task") tasks.push(makeRecordRow(record, "agent"));
  }

  const endedRecords = records
    .filter((record) => rowList(record) === "done")
    .map((record, index) => {
      const at = endedAt(record);
      const parsed = parseMoment(at);
      return {
        record,
        index,
        hasTime: parsed !== null,
        millis: parsed !== null ? DateTime.toEpochMillis(parsed) : 0,
      };
    })
    .sort((a, b) => {
      if (a.hasTime !== b.hasTime) return a.hasTime ? -1 : 1;
      if (a.hasTime && a.millis !== b.millis) return b.millis - a.millis;
      return a.index - b.index;
    });

  const done: Array<ServedWorkListRow> = endedRecords.map(({ record }) =>
    makeRecordRow(record, isTask(record) ? "agent" : "user"),
  );

  return { questions, tasks, done };
};

// ============================================================================
// Thread browser helpers
// ============================================================================

export const unreadOpenThreads = <
  T extends Readonly<{
    readonly resolved?: unknown;
    readonly unread: Readonly<Record<string, string>>;
  }>,
>(
  threads: ReadonlyArray<T>,
): Array<T> =>
  threads.filter((thread) => !thread.resolved && Object.keys(thread.unread).length > 0);

export const threadCounts = (
  threads: ReadonlyArray<
    Readonly<{
      readonly resolved?: unknown;
      readonly unread: Readonly<Record<string, string>>;
    }>
  >,
): { readonly open: number; readonly unread: number } => ({
  open: threads.filter((thread) => !thread.resolved).length,
  unread: unreadOpenThreads(threads).length,
});

export const progressEnds = (
  thread: FoldedThread,
  owedSince: number | null,
  runs: (message: FoldedMessage) => boolean,
): Map<string, string | null> => {
  const superseded = progressCompletions(thread);
  const ends = new Map<string, string | null>();
  for (const message of spokenMessages(thread)) {
    if (!message.ephemeral) continue;
    const by = superseded.get(message.id);
    if (by !== undefined) {
      ends.set(message.id, by.no_reply ? null : by.id);
    } else if ((owedSince === null || owedSince > message.seq) && !runs(message)) {
      ends.set(message.id, null);
    }
  }
  return ends;
};

export const goneElement = (
  thread: FoldedThread,
  held: ReadonlyMap<string, unknown>,
): DescribedElement | null => {
  const about = aboutElement(thread);
  if (about !== null && held.has(about)) return null;
  return threadElement(thread);
};

export const viewThreadLeading = (
  records: ReadonlyArray<WorkRecord>,
  threads: ReadonlyArray<
    Readonly<{ readonly id: string; readonly resolved?: unknown }>
  >,
  rawThreads: ReadonlyMap<string, FoldedThread>,
  workflows: ReadonlyArray<
    Readonly<{
      readonly subject: Readonly<{ readonly kind: string }>;
      readonly task?: string | null;
    }>
  >,
): Map<string, string | null> => {
  const openRecords = new Map<string, Array<WorkRecord>>();
  for (const record of records) {
    if (record.thread !== null && isOpen(record)) {
      getOrInsert(openRecords, record.thread, () => []).push(record);
    }
  }
  const widgetUpdates = new Set<string>();
  for (const entry of workflows) {
    if (
      entry.subject.kind === "widget" &&
      Predicate.isString(entry.task) &&
      entry.task.length > 0
    ) {
      widgetUpdates.add(entry.task);
    }
  }

  const result = new Map<string, string | null>();
  for (const thread of threads) {
    if (thread.resolved) {
      result.set(thread.id, null);
      continue;
    }
    const raw = rawThreads.get(thread.id);
    if (raw === undefined) {
      result.set(thread.id, null);
      continue;
    }
    const waitingTurns = updatesToAnswer(raw);
    const quietReactionOnly =
      waitingTurns.length > 0 &&
      waitingTurns.every((turn) => isReactionChip(turn, raw));
    const candidates = (openRecords.get(thread.id) ?? []).filter(
      (record) =>
        !(
          quietReactionOnly &&
          record.source.kind === "update" &&
          record.state === "waiting" &&
          record.reason !== "handed_back" &&
          !widgetUpdates.has(record.id)
        ),
    );
    const speaks = leading(candidates);
    result.set(thread.id, speaks !== null ? speaks.id : null);
  }
  return result;
};
