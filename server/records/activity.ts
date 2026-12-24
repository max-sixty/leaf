/**
 * Claimant turn, canonical page activity, `WorkState`, work lists, and thread
 * browser summaries.
 *
 * Pure TypeScript using Effect `DateTime` and `Duration` (zero `new Date()`,
 * zero `Date.now()`, zero global caches or hidden I/O).
 */
import { DateTime, Duration, Option, Predicate } from "effect";
import type { SourceReading } from "../source/reading";
import { EMPTY_COMPOSED_REGISTRY } from "../source/registry";
import { type EventRecord, type FoldedMessage, getOrInsert } from "./events";
import { type DescribedElement, aboutElement, threadElement } from "./facts";
import { answeredInWords, threadTopics } from "./questions";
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

const maxMoment = (
  moments: ReadonlyArray<DateTime.DateTime | null | undefined>,
): DateTime.DateTime | null => {
  let best: DateTime.DateTime | null = null;
  for (const m of moments) {
    if (m === null || m === undefined) continue;
    if (best === null || DateTime.isGreaterThan(m, best)) best = m;
  }
  return best;
};

const minMoment = (
  moments: ReadonlyArray<DateTime.DateTime>,
): DateTime.DateTime | null => {
  let best: DateTime.DateTime | null = null;
  for (const m of moments) {
    if (best === null || DateTime.isLessThan(m, best)) best = m;
  }
  return best;
};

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
// Session phase helpers (`src/leaf/base/sessions.py`)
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
  readonly handover: Readonly<{ readonly ts?: string }>;
  readonly unanswered_wake: string | null;
  readonly live_turn?: Readonly<{
    readonly state: string | null;
    readonly since: string | null;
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
// Activity (`src/leaf/records/activity.py`)
// ============================================================================

export interface Turn {
  readonly running: boolean;
  readonly ended: DateTime.DateTime | null;
  readonly renewed: DateTime.DateTime | null;
  readonly step: string | null;
  readonly step_since: DateTime.DateTime | null;
}

export interface ServedWorkflow extends Omit<
  WorkflowEvidence,
  "start" | "pickup" | "handed_back"
> {
  readonly state: StandingState;
  readonly reason: string | null;
  readonly taken_in: boolean;
  readonly thread?: string | null;
}

export interface ServedAnswer extends ServedWorkflow {
  readonly task: string;
  readonly queued: boolean;
  readonly handling: boolean;
  readonly answer: AnswerAddress;
}

export interface CanonicalActivity {
  readonly presence: "here" | "away" | "gone";
  readonly state: "running" | "stalled" | "waiting" | "idle";
  readonly reason: string | null;
  readonly intervention: "terminal" | "nudge" | "reclaim" | null;
  readonly detail: string;
  readonly detail_source: {
    readonly event_id: string;
    readonly item: string;
  } | null;
  readonly observed: string;
  readonly observed_kind: string | null;
  readonly counts: {
    readonly running: number;
    readonly waiting: number;
    readonly stalled: number;
    readonly undelivered: number;
  };
  readonly ts: string | null;
  readonly next_transition_at: string | null;
  readonly workflows: ReadonlyArray<ServedWorkflow>;
  readonly own_tasks: ReadonlyArray<OwnTaskRecord>;
  readonly records: ReadonlyArray<UpdateTaskRecord>;
  readonly answers: ReadonlyArray<ServedAnswer>;
}

export interface ActivityState extends PresenceReading {
  readonly activity: CanonicalActivity;
  readonly cursor: number;
}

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
  mayReceive = true,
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
  mayReceive = true,
): string =>
  answer.kind === "reply"
    ? replyCommand(answer, pageDir, mayReceive)
    : `\`leaf task status ${pageDir} ${answer.action} done\``;

export const unansweredSummary = (
  answers: ReadonlyArray<Readonly<{ readonly answer: AnswerAddress }>>,
  pageDir: string,
  of = "",
  mayReceive = true,
): string => {
  const commands = answers
    .map((item) => answerCommand(item.answer, pageDir, mayReceive))
    .join("; ");
  const updates = `user update${answers.length !== 1 ? "s" : ""}`;
  return `${answers.length} ${of ? `${of} ` : ""}${updates} with no answer (${commands})`;
};

export const acknowledgedAnswers = (
  state: ActivityState,
): ReadonlyArray<ServedAnswer> =>
  state.activity.answers.filter((item) => item.seq <= state.cursor);

export const blockingAnswers = (state: ActivityState): ReadonlyArray<ServedAnswer> =>
  acknowledgedAnswers(state).filter((item) => !item.queued);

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

export const holdingStart = (
  owed: Readonly<{
    readonly handed_seq: number | null;
    readonly seq: number;
    readonly started_by: ReadonlyArray<WorkflowStartEntry>;
  }>,
  state: PresenceReading,
): WorkflowStartEntry | null => {
  const delivered = owed.handed_seq ?? owed.seq;
  for (const start of owed.started_by) {
    if (
      start.session === (state.claim_session ?? null) &&
      Predicate.isNumber(start.seq) &&
      start.seq >= delivered &&
      Predicate.isString(start.ts) &&
      startHolds(
        {
          ts: start.ts,
          turn: Predicate.isString(start.turn) ? start.turn : null,
        },
        state,
      )
    ) {
      return start;
    }
  }
  return null;
};

export const inHand = (
  owed: Readonly<{
    readonly handed_seq: number | null;
    readonly seq: number;
    readonly started_by: ReadonlyArray<WorkflowStartEntry>;
  }>,
  state: PresenceReading,
): boolean => holdingStart(owed, state) !== null;

export const itemIds = (item: Readonly<Record<string, unknown>>): Set<string> => {
  if (Predicate.isString(item["input"])) {
    const out = new Set<string>([item["input"]]);
    if (Array.isArray(item["started_by"])) {
      for (const start of item["started_by"] as ReadonlyArray<
        Readonly<Record<string, unknown>>
      >) {
        if (Predicate.isString(start["item"])) out.add(start["item"]);
      }
    }
    return out;
  }
  return new Set([String(item["id"])]);
};

export const turnAnswers = (state: ActivityState): ReadonlyArray<ServedAnswer> =>
  blockingAnswers(state).filter((item) => !inHand(item, state));

export const answersLeft = (state: ActivityState): ReadonlyArray<ServedAnswer> =>
  turnAnswers(state).filter((item) => item.answer.ref !== undefined);

export const dueOwnTasks = (state: ActivityState): ReadonlyArray<OwnTaskRecord> =>
  state.activity.own_tasks.filter(
    (task) =>
      (task.state === "waiting" || task.state === "stalled") && !waitsOnStep(task),
  );

export const markedRunning = (
  state: ActivityState,
): ReadonlyArray<{
  readonly id: string;
  readonly text: string;
  readonly ts: string;
}> => {
  const session = state.claim_session ?? null;
  const items = new Map<
    string,
    { readonly id: string; readonly text: string; readonly ts: string }
  >();
  for (const owed of state.activity.answers) {
    const start = holdingStart(owed, state);
    if (start !== null) {
      const id = String(start.item);
      items.set(id, { id, text: String(start.text), ts: String(start.ts) });
    }
  }
  for (const task of state.activity.own_tasks) {
    if (
      task.state === "running" &&
      task.start !== null &&
      task.start.session === session &&
      !items.has(task.id)
    ) {
      items.set(task.id, {
        id: task.id,
        text: task.start.text,
        ts: task.start.ts,
      });
    }
  }
  return [...items.values()];
};

const elapsedMinutes = (ts: string, now: DateTime.DateTime): number => {
  const moment = parseMoment(ts);
  if (moment === null) return 0;
  return Math.trunc(
    (DateTime.toEpochMillis(now) - DateTime.toEpochMillis(moment)) / 60_000,
  );
};

export const runningList = (
  items: ReadonlyArray<{
    readonly id: string;
    readonly text: string;
    readonly ts: string;
  }>,
  now: DateTime.DateTime,
): string => {
  const one = items.length === 1;
  const named = items
    .map(
      (item) =>
        `${item.id} (\u201c${item.text}\u201d, for ${elapsedMinutes(item.ts, now)} min)`,
    )
    .join("; ");
  return (
    `${items.length} item${one ? "" : "s"} you marked running ` +
    `read${one ? "s" : ""} On it until you answer or settle ` +
    `${one ? "it" : "each"}: ${named}`
  );
};

export const ownTaskChoices = (
  ownTasks: ReadonlyArray<OwnTaskRecord>,
  pageDir: string,
): string => {
  const named = ownTasks
    .map((task) => `${task.id} (${String(task.prompt.text)})`)
    .join("; ");
  return (
    `Leaf sees no work of yours going on for ${ownTasks.length} waiting ` +
    `task${ownTasks.length !== 1 ? "s" : ""}: ${named}. Set each with ` +
    `\`leaf task status ${pageDir} <id> ...\`: ` +
    '`running --text "<what you are doing>"` if you go on with it; ' +
    '`on_hold --text "<what>"` if it waits on anything else; `later` to defer it; ' +
    'or `done|dropped --text "<detail>"` to end it'
  );
};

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
  const newest = maxMoment([opened, closed, since]);
  let step: string | null = null;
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

  if (!turnOpen(present) || opened === null) {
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
  const renewed = maxMoment([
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
): string | null => {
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

interface MutableWorkflowItem {
  id: string;
  input: string;
  message: string | null;
  seq: number;
  revision: number | null;
  subject: TaskSubject;
  coordinate: ReadonlyArray<string>;
  task: string | null;
  ts: string | null;
  delivery_seq: number | null;
  delivery_session: string | null;
  delivery_turn: string | null;
  handed_seq: number | null;
  detail: string | null;
  detail_seq: number | null;
  agent: string | null;
  session: string | null;
  failure: { readonly id: string; readonly attempt: string | null } | null;
  started_by: ReadonlyArray<WorkflowStartEntry>;
  state: StandingState;
  reason: string | null;
  taken_in: boolean;
  queued: boolean;
  handling: boolean;
}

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
    const { start, pickup, handed_back, ...rest } = raw;
    let state: StandingState = "waiting";
    let reason: string | null = null;
    let takenIn = pickup === "opened";
    let handling = false;
    let ts = rest.ts;
    let detail = rest.detail;
    let detailSeq = rest.detail_seq;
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
        detail = null;
        detailSeq = null;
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

    const item: MutableWorkflowItem = {
      ...rest,
      ts,
      detail,
      detail_seq: detailSeq,
      agent,
      session,
      state,
      reason,
      taken_in: takenIn,
      queued: pickup === "queued" && !(start !== null && held),
      handling,
    };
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
      reason: string | null;
      leading?: string | null;
    }
  >,
  Map<string, StartInfo>,
] => {
  const result: Array<
    OwnTaskRecord & {
      state: StandingState;
      reason: string | null;
      start: OwnTaskRecord["start"];
      leading?: string | null;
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
  let reason: string | null = null;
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
    reason = strongestLeft.reason;
    const seen = maxMoment([parseMoment(ts), turn.ended ?? turn.renewed]);
    ts = seen !== null ? formatMomentIso(seen) : null;
  } else if (
    answers.length > 0 ||
    ownTasks.some((task) => task.state !== "later" && !waitsOnStep(task))
  ) {
    state = "waiting";
  } else {
    state = "idle";
  }

  const working = state === "running";
  const background =
    turn.step === WORKING &&
    turn.step_since !== null &&
    turn.ended !== null &&
    DateTime.toEpochMillis(turn.step_since) === DateTime.toEpochMillis(turn.ended);
  const intervention: "terminal" | "nudge" | "reclaim" | null =
    working && turn.step === TERMINAL
      ? "terminal"
      : !working && presence === "away" && stranded.length > 0
        ? "nudge"
        : presence === "gone" && answers.length > 0
          ? "reclaim"
          : null;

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
  const nextTransition = minMoment(deadlines);

  return {
    presence,
    state,
    reason,
    intervention,
    detail,
    detail_source: detailSource,
    observed: working && background ? BACKGROUND_DETAIL : "",
    observed_kind: working ? turn.step : null,
    counts,
    ts,
    next_transition_at:
      nextTransition !== null ? formatMomentIso(nextTransition) : null,
    workflows: servedWorkflowsList,
    own_tasks: ownTasks,
    records: standRecords(updates, servedWorkflowsList),
    answers: servedAnswers,
  };
};

// ============================================================================
// WorkState (`src/leaf/records/work_state.py`)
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

  activityState(): ActivityState {
    return {
      ...this.presence,
      cursor: this.presence.cursor ?? 0,
      activity: this.activity,
    };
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
// Work lists (`src/leaf/serving/served_state/work_lists.py`)
// ============================================================================

interface WorkListRow {
  readonly kind: "task" | "question";
  readonly id: string;
  readonly owner: "user" | "agent";
  readonly subject: Readonly<Record<string, unknown>>;
  readonly thread: string | null;
  readonly also: ReadonlyArray<string>;
}

export interface WorkLists {
  readonly questions: ReadonlyArray<WorkListRow>;
  readonly tasks: ReadonlyArray<WorkListRow>;
  readonly done: ReadonlyArray<WorkListRow>;
}

const rowSubject = (record: WorkRecord): Readonly<Record<string, unknown>> => {
  const source = record.source;
  if (isTask(record)) return source.subject ?? { kind: "page" };
  if (source.kind === "message") return { kind: "thread", id: record.thread };
  if (source.kind === "widget") return { kind: "widget", id: source.id };
  return { kind: "page" };
};

interface MutableWorkListRow {
  kind: "task" | "question";
  id: string;
  owner: "user" | "agent";
  subject: Readonly<Record<string, unknown>>;
  thread: string | null;
  also: Array<string>;
}

const makeRecordRow = (
  record: WorkRecord,
  owner: "user" | "agent",
): MutableWorkListRow => ({
  kind: isTask(record) ? "task" : "question",
  id: record.id,
  owner,
  subject: rowSubject(record),
  thread: record.thread,
  also: [],
});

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
): Array<WorkListRow> => {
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
  const topics = threadTopics(subsetThreads, pageQuestions, within);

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

  const tasks: Array<WorkListRow> = servedOrder.map((id) =>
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

  const done: Array<WorkListRow> = endedRecords.map(({ record }) =>
    makeRecordRow(record, isTask(record) ? "agent" : "user"),
  );

  return { questions, tasks, done };
};

// ============================================================================
// Thread browser helpers (`served_state/thread.py`, `served_state/browser.py`)
// ============================================================================

export const unreadOpenThreads = <
  T extends Readonly<{
    readonly resolved?: unknown;
    readonly unread?:
      | ReadonlyArray<unknown>
      | Readonly<Record<string, unknown>>
      | ReadonlyMap<string, unknown>
      | null;
  }>,
>(
  threads: ReadonlyArray<T>,
): Array<T> =>
  threads.filter(
    (thread) =>
      !thread.resolved &&
      thread.unread !== undefined &&
      thread.unread !== null &&
      (Array.isArray(thread.unread)
        ? thread.unread.length > 0
        : thread.unread instanceof Map
          ? thread.unread.size > 0
          : Object.keys(thread.unread).length > 0),
  );

export const threadCounts = (
  threads: ReadonlyArray<
    Readonly<{
      readonly resolved?: unknown;
      readonly unread?:
        | ReadonlyArray<unknown>
        | Readonly<Record<string, unknown>>
        | ReadonlyMap<string, unknown>
        | null;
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
