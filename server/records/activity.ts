/**
 * Claimant turn, canonical page activity, `WorkState`, work lists, and thread
 * browser summaries.
 *
 * Pure TypeScript using Effect `DateTime` and `Duration` (zero `new Date()`,
 * zero `Date.now()`, zero global caches or hidden I/O).
 */
import { DateTime, Duration, Option, Predicate, type Types } from "effect";
import { isReactionChip } from "../../browser/runtime/shared/thread-readings";
import { isTask, rowList, waitsOnStep } from "../../browser/runtime/shared/work-status";
import { parseRfc3339DateTime } from "../platform/rfc3339";
import { getOrInsert } from "../platform/util";
import type { SourceReading } from "../source/reading";
import { EMPTY_COMPOSED_REGISTRY } from "../source/registry";
import { type EventRecord, type FoldedMessage, acknowledged } from "./events";
import { type DescribedElement, aboutElement, threadElement } from "./facts";
import { answeredInWords, discussedBy, threadTopics } from "./questions";
import type {
  ActivityDetailSource,
  ServedCompactActivity,
  ServedStallReason,
  ServedStart,
  ServedSubject,
  ServedStep,
  ServedWorkListRow,
  ServedWorkReason,
  ServedWorkflow,
  ServedWorkflowLine,
  ServedWorkflowState,
} from "./served-readings";
import {
  STRANDED,
  type WorkStatusState,
  type WorkRecord,
  compareTuples,
  isOpen,
  leading,
  strength,
} from "./work-status";
import { goalLeads } from "./goals";
import {
  type AnswerAddress,
  type OwnTaskRecord,
  type TaskSubject,
  type UpdateTaskRecord,
  answerAddress,
  answerRef,
  lastStart,
} from "./tasks";
import { type WorkflowEvidence, WorkReading, pageWork } from "./workflows";
import {
  type FoldedThread,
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
export const AWAITING_USER = "awaiting_user";

const parseMoment = (value: string | null | undefined): DateTime.DateTime | null =>
  Predicate.isString(value) ? Option.getOrNull(parseRfc3339DateTime(value)) : null;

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

export type SessionPhase = "unstarted" | "open" | "closed" | "ended";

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
  readonly handoff: Readonly<{ readonly ts?: string }>;
  readonly unanswered_wake: string | null;
  readonly live_turn?: Readonly<{
    readonly state: string | null;
    readonly since: string | null;
    readonly blocked?: Readonly<{
      readonly call: string | null;
      readonly refused: string | null;
      readonly at: string;
      readonly turn: string | null;
    }>;
  }> | null;
  readonly cursor?: number;
  readonly [key: string]: unknown;
}

export const sessionPhase = (
  record: Readonly<Record<string, unknown>> | null | undefined,
): SessionPhase | null => {
  if (record === null || record === undefined) return null;
  if (record["ended"] !== undefined && record["ended"] !== null) return "ended";
  if (record["turn_closed"] !== undefined && record["turn_closed"] !== null) {
    return "closed";
  }
  if (record["turn"] !== undefined && record["turn"] !== null) return "open";
  return "unstarted";
};

export const turnOpen = (
  record: Readonly<Record<string, unknown>> | null | undefined,
  turnId: string | null = null,
): boolean =>
  sessionPhase(record) === "open" &&
  record !== null &&
  record !== undefined &&
  (turnId === null || record["turn"] === turnId);

// ============================================================================
// Activity
// ============================================================================

export interface Turn {
  readonly running: boolean;
  readonly ended: DateTime.DateTime | null;
  readonly renewed: DateTime.DateTime | null;
  readonly step: ServedStep | null;
}

export type ServedAnswer = ServedWorkflow & {
  readonly task: string;
  readonly queued: boolean;
  readonly handling: boolean;
  readonly answer: AnswerAddress;
};

export type CanonicalActivity = ServedCompactActivity & {
  readonly detail_source: typeof ActivityDetailSource.Type;
  readonly workflows: ReadonlyArray<ServedWorkflow>;
  readonly own_tasks: ReadonlyArray<OwnTaskRecord>;
  readonly records: ReadonlyArray<UpdateTaskRecord>;
  readonly answers: ReadonlyArray<ServedAnswer>;
};

export const handoff = (
  events: ReadonlyArray<EventRecord>,
): Readonly<{ readonly ts?: string }> => {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.kind === "handoff") return { ts: event.ts };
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
): ServedWorkflow["started_by"][number] | undefined =>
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

/** The newest thing the user has said or answered on the page since `moment`. */
const wroteSince = (
  events: ReadonlyArray<EventRecord>,
  moment: DateTime.DateTime,
): EventRecord | null => {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    const ts = parseMoment(event.ts);
    if (ts !== null && DateTime.isLessThanOrEqualTo(ts, moment)) return null;
    if (
      event.author === "user" &&
      (event.kind === "comment" ||
        event.kind === "reply" ||
        event.kind === "action" ||
        event.kind === "undo")
    ) {
      return event;
    }
  }
  return null;
};

/** The user's inputs that a turn of the session was handed. */
const handedIn = (
  events: ReadonlyArray<EventRecord>,
  session: string | null,
  turn: string | null,
): ReadonlySet<string> => {
  const inputs = new Set<string>();
  for (const event of events) {
    if (
      event.kind === "delivery" &&
      event.phase === "opened" &&
      event.session === session &&
      event.turn === turn
    ) {
      for (const id of event.events) inputs.add(id);
    }
  }
  return inputs;
};

export const claimantTurn = (
  present: PresenceReading,
  events: ReadonlyArray<EventRecord>,
  now: DateTime.DateTime,
): Turn => {
  const opened = parseMoment(present.turn_opened);
  const closed = parseMoment(present.turn_closed);
  if (present.session_alive !== true) {
    return { running: false, ended: closed, renewed: null, step: null };
  }
  const live = present.live_turn ?? { state: null, since: null };
  const said = live.state;
  const since = parseMoment(live.since);
  const newest = latestMoment([opened, closed, since]);
  const isNewest = (moment: DateTime.DateTime | null) =>
    moment !== null &&
    newest !== null &&
    DateTime.toEpochMillis(moment) === DateTime.toEpochMillis(newest);
  const taking = (
    kind: ServedStep["kind"],
    from: DateTime.DateTime | null,
    blocked: ServedStep["blocked"] = null,
  ) => ({
    kind,
    since: from !== null ? DateTime.formatIsoOffset(from) : null,
    blocked,
  });
  const held = live.blocked
    ? { call: live.blocked.call, refused: live.blocked.refused }
    : null;
  const atDialog =
    said === AWAITING_USER && isNewest(since)
      ? taking(AWAITING_USER, since, held)
      : null;
  // A refused call, or work the user stopped, waits for the user as a dialog does, but
  // the agent goes on hearing the page. So a refusal waits only until the user writes
  // there again, and stopped work only once they have, since until then the stop is all
  // they asked for.
  const heldAt = said === "idle" && held ? parseMoment(live.blocked!.at) : null;
  const betweenTurns =
    heldAt !== null &&
    (wroteSince(events, heldAt) === null) === (held!.refused !== null)
      ? taking(AWAITING_USER, heldAt, held)
      : null;

  if (!turnOpen(present) || opened === null) {
    const step =
      said === "busy"
        ? taking(isNewest(closed) ? "background" : "working", newest)
        : (atDialog ?? betweenTurns);
    return { running: false, ended: closed, renewed: null, step };
  }
  if (atDialog !== null) {
    return { running: true, ended: null, renewed: null, step: atDialog };
  }
  if (
    said === "idle" &&
    since !== null &&
    DateTime.isGreaterThanOrEqualTo(since, opened)
  ) {
    return { running: false, ended: since, renewed: null, step: null };
  }
  const renewed = latestMoment([
    opened,
    parseMoment(present.handoff.ts),
    parseMoment(lastStart(events, present.claim_session)),
  ])!;
  return {
    running: DateTime.isLessThan(now, DateTime.addDuration(renewed, WORKING_GRACE)),
    ended: null,
    renewed,
    step: said === "busy" ? taking("working", opened) : null,
  };
};

export const takesInput = (present: PresenceReading, turn: Turn): boolean =>
  present.listening || (turn.running && present.turn_takes_input);

export const nudgeDue = (present: PresenceReading, turn: Turn): boolean =>
  turn.ended !== null && !takesInput(present, turn);

export const sourceHandedOff = (
  present: PresenceReading,
  turn: Turn,
  savedNs: bigint,
): boolean => {
  if (!turn.running) return true;
  const declared = parseMoment(present.handoff.ts);
  if (declared === null) return false;
  return DateTime.toEpochMillis(declared) >= Number(savedNs / 1_000_000n);
};

const startLapse = (
  start: ServedStart,
  present: PresenceReading,
  now: DateTime.DateTime,
): "stopped" | "quiet" | null => {
  if (start.session !== null && start.session === present.claim_session) {
    return startHolds(start, present) ? null : "stopped";
  }
  const written = parseMoment(start.ts);
  const taken = parseMoment(present.claimed_at);
  if (written !== null && taken !== null && DateTime.isLessThan(written, taken)) {
    return "stopped";
  }
  return isQuiet(start.ts, now, WORKING_GRACE) ? "quiet" : null;
};

type WorkflowStatus = Types.Mutable<ServedWorkflow> & {
  queued: boolean;
  handling: boolean;
};

const resolveWorkflowStatuses = (
  evidence: ReadonlyArray<WorkflowEvidence>,
  present: PresenceReading,
  now: DateTime.DateTime,
  options: {
    readonly held: boolean;
    readonly turn: Turn;
    readonly owed: ReadonlySet<string>;
    readonly onIt: ReadonlyMap<string, string>;
  },
): readonly [Array<WorkflowStatus>, Map<string, ServedStart>, Array<string | null>] => {
  const { held, turn, owed, onIt } = options;
  const result: Array<WorkflowStatus> = [];
  const starts = new Map<string, ServedStart>();
  const sent: Array<string | null> = [];
  const left: Array<WorkflowStatus> = [];

  for (const raw of evidence) {
    const {
      start,
      pickup,
      delivery_failed,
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

    if (delivery_failed) {
      state = "waiting";
      reason = "delivery_failed";
      takenIn = true;
    } else if (start !== null && held) {
      ts = start.ts;
      takenIn = true;
      reason = startLapse(start, present, now);
      if (reason === null) {
        state = "running";
        starts.set(rest.id, start);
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
        if (!handling && owed.has(rest.task)) {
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
      blocked: null,
      delivered: takenIn,
      thread: null,
      queued: pickup === "queued" && !(start !== null && held),
      handling,
    };
    const item: WorkflowStatus =
      rawSubject.kind === "widget"
        ? { ...common, subject: rawSubject, revision: rawRevision as number }
        : { ...common, subject: rawSubject, revision: rawRevision };
    if (
      !delivery_failed &&
      !(start !== null && held) &&
      pickup === "opened" &&
      !handling &&
      owed.has(rest.task)
    ) {
      left.push(item);
    }
    result.push(item);
  }

  const covered = new Set<string>();
  for (const item of result) {
    if (starts.has(item.id)) covered.add(item.task);
  }
  for (const item of left) {
    if (covered.has(item.task)) {
      item.state = "waiting";
      item.reason = null;
    }
  }
  return [result, starts, sent];
};

const resolveOwnTaskStatuses = (
  ownTasks: ReadonlyArray<OwnTaskRecord>,
  present: PresenceReading,
  now: DateTime.DateTime,
  held: boolean,
): readonly [
  Array<
    OwnTaskRecord & {
      state: WorkStatusState;
      reason: ServedWorkReason;
      leading: string | null;
    }
  >,
  Map<string, ServedStart>,
] => {
  const result: Array<
    OwnTaskRecord & {
      state: WorkStatusState;
      reason: ServedWorkReason;
      start: OwnTaskRecord["start"];
      leading: string | null;
    }
  > = [];
  const starts = new Map<string, ServedStart>();
  for (const raw of ownTasks) {
    const task = { ...raw };
    if (task.start !== null && held) {
      const reason = startLapse(task.start, present, now);
      if (reason === null) {
        task.state = "running";
        task.reason = null;
        starts.set(task.id, task.start);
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

const resolveRecordStatuses = (
  updates: ReadonlyArray<UpdateTaskRecord>,
  workflows: ReadonlyArray<ServedWorkflow>,
): Array<UpdateTaskRecord> => {
  const serving = new Map<string, Array<ServedWorkflow>>();
  for (const item of workflows) {
    getOrInsert(serving, item.task, () => []).push(item);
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
        delivered: strongest.delivered,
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
  const handed = present.handoff;
  const updates = work.updates.all;
  const owing = new Map<string, UpdateTaskRecord>();
  const owed = new Set<string>();
  for (const record of updates) {
    if (record.next_actor === "agent") {
      owing.set(record.source.id, record);
      owed.add(record.id);
    }
  }
  const unclaimed =
    present.session_alive === false ||
    (present.session_alive === null && !present.listening);
  const held = !unclaimed;

  const [mutableWorkflows, starts, sent] = resolveWorkflowStatuses(
    work.workflows,
    present,
    now,
    { held, turn, owed, onIt },
  );
  const [ownTasks, ownStarts] = resolveOwnTaskStatuses(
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

  const owedAnswer = (item: WorkflowStatus): AnswerAddress => {
    const address = answerAddress(owing.get(item.input)!);
    return handedOverInputs.has(item.input)
      ? { ...address, ref: answerRef(pageDir, item.input, owner) }
      : address;
  };

  const inHandStarts = new Map<string, ServedStart>([...starts, ...ownStarts]);

  const answers = mutableWorkflows.filter((item) => owing.has(item.input));
  const woken = parseMoment(present.unanswered_wake);
  const missed =
    woken !== null &&
    answers.some((item) => !item.delivered && isQuiet(item.ts, woken, ZERO_GRACE));
  const turnActive = turn.running || turn.step?.kind === "working";
  const takingInput =
    !missed &&
    (takesInput(present, turn) ||
      (turnActive && (present.turn_takes_input || present.input_wakes)) ||
      (nudgeDue(present, turn) && present.input_wakes));
  const presence: "here" | "away" | "gone" = unclaimed
    ? "gone"
    : takingInput
      ? "here"
      : "away";

  // While the session is away nothing can wake it, so an unpicked update is
  // undelivered at once instead of waiting out PICKUP_GRACE.
  if (presence === "away") {
    for (const item of mutableWorkflows) {
      if (!item.delivered && !item.queued && item.state === "waiting") {
        item.state = "stalled";
        item.reason = "undelivered";
      }
    }
  }

  const live = present.live_turn;
  if (turn.step?.kind === AWAITING_USER && live?.state === "idle" && live.blocked) {
    // Only what the refused turn was handed waits, or the last thing the user wrote after
    // a stop, and it waits even where the agent has answered it, as with "not pushed yet".
    const inputs =
      live.blocked.refused !== null
        ? handedIn(work.events, owner, live.blocked.turn)
        : [wroteSince(work.events, parseMoment(live.blocked.at)!)!.id];
    const open = new Map(mutableWorkflows.map((item) => [item.input, item]));
    const waiting = new Set<string>();
    for (const input of inputs) {
      let item = open.get(input);
      if (item === undefined) {
        const settled = work.handoverOf(input);
        if (settled === null) continue;
        [[item]] = resolveWorkflowStatuses(
          [{ ...settled, start: null }],
          present,
          now,
          {
            held,
            turn,
            owed,
            onIt,
          },
        );
        mutableWorkflows.push(item!);
      }
      item!.state = "waiting";
      item!.reason = AWAITING_USER;
      if (item!.subject.kind === "thread") waiting.add(item!.subject.id);
    }
    for (const task of ownTasks) {
      if (task.thread !== null && waiting.has(task.thread)) task.reason = AWAITING_USER;
    }
  } else if (turn.step?.kind === AWAITING_USER) {
    for (const item of [...mutableWorkflows, ...ownTasks]) {
      const start = inHandStarts.get(item.id);
      if (
        start !== undefined &&
        start.session === (present.claim_session ?? null) &&
        start.turn === (present.turn ?? null)
      ) {
        item.reason = AWAITING_USER;
      }
    }
    for (const item of mutableWorkflows) {
      if (
        item.reason === "undelivered" ||
        (item.state === "waiting" && item.reason === null)
      ) {
        item.state = "waiting";
        item.reason = AWAITING_USER;
      } else if (item.state === "running" && !inHandStarts.has(item.id)) {
        // Running by a progress line alone, which no start gives a turn.
        item.reason = AWAITING_USER;
      }
    }
  }

  for (const item of mutableWorkflows) {
    if (item.reason === AWAITING_USER) item.blocked = turn.step?.blocked ?? null;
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

  const handling = answers.filter((item) => item.handling);
  const stranded = answers.filter(
    (item) =>
      item.state === "stalled" && item.reason !== null && STRANDED.has(item.reason),
  );
  const attended = presence === "here" || presence === "away";
  const silent = turn.renewed !== null && !turn.running;
  // A session still taking a step may yet come back to what its last turn left.
  const left = answers.filter(
    (item) =>
      turn.step === null &&
      item.state === "stalled" &&
      (item.reason === "quiet" ? silent : presence !== "here"),
  );

  let state: "running" | "stalled" | "waiting" | "idle";
  let reason: ServedStallReason | null = null;
  let detail = "";
  let detailSource: typeof ActivityDetailSource.Type = null;
  let ts: string | null = handed.ts ?? null;

  if (attended && inHandStarts.size > 0) {
    let newestStart: ServedStart | null = null;
    for (const s of inHandStarts.values()) {
      if (newestStart === null || s.seq > newestStart.seq) newestStart = s;
    }
    state = "running";
    detail = newestStart!.text ?? "";
    ts = newestStart!.ts;
    detailSource = { event_id: newestStart!.id, item: newestStart!.item };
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
    ts = seen !== null ? DateTime.formatIsoOffset(seen) : null;
  } else if (
    answers.length > 0 ||
    ownTasks.some((task) => task.state !== "later" && !waitsOnStep(task))
  ) {
    state = "waiting";
  } else {
    state = "idle";
  }

  const servedAnswers: Array<ServedAnswer> = answers.map((item) => ({
    ...item,
    task: owing.get(item.input)!.id,
    answer: owedAnswer(item),
  }));

  const counts = { running: 0, waiting: 0, stalled: 0, undelivered: 0 };
  for (const item of answers) {
    const bucket =
      !item.delivered && item.state !== "running" ? "undelivered" : item.state;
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
      nextTransition !== null ? DateTime.formatIsoOffset(nextTransition) : null,
    step: turn.step,
    workflows: servedWorkflowsList,
    own_tasks: ownTasks,
    records: resolveRecordStatuses(updates, servedWorkflowsList),
    answers: servedAnswers,
  };

  if (state === "running" && (presence === "here" || presence === "away")) {
    return {
      ...shared,
      presence,
      state: "running",
      reason: null,
      intervention: null,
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
    };
  }
  if (state === "waiting") {
    return {
      ...shared,
      presence,
      state: "waiting",
      reason: null,
      intervention: presence === "gone" && answers.length > 0 ? "reclaim" : null,
    };
  }
  return {
    ...shared,
    presence,
    state: "idle",
    reason: null,
    intervention: null,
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
        message.progress &&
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
    const record = byId.get(workflow.task);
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
  workflows: ReadonlyArray<Readonly<{ readonly task: string }>>,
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
    if (owing.has(workflow.task) && !seenServed.has(workflow.task)) {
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

export const progressEnds = (
  thread: FoldedThread,
  owedSince: number | null,
  runs: (message: FoldedMessage) => boolean,
): Map<string, string | null> => {
  const superseded = progressCompletions(thread);
  const ends = new Map<string, string | null>();
  for (const message of spokenMessages(thread)) {
    if (!message.progress) continue;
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
      waitingTurns.length > 0 && waitingTurns.every(isReactionChip);
    const candidates = (openRecords.get(thread.id) ?? []).filter(
      (record) =>
        !(
          quietReactionOnly &&
          record.source.kind === "update" &&
          record.state === "waiting" &&
          record.reason !== "delivery_failed" &&
          !widgetUpdates.has(record.id)
        ),
    );
    const speaks = leading(candidates);
    result.set(thread.id, speaks !== null ? speaks.id : null);
  }
  return result;
};
