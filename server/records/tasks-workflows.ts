/**
 * Tasks, goals, read state, workflows (handovers), and `WorkReading`
 * (`src/leaf/records/{tasks,goals,read_state,workflows,work_reading}.py`).
 *
 * Pure TypeScript folds with zero I/O, zero Effect services, zero mutable
 * global `page_memory` caches, and zero in-place mutation of shared readings.
 */
import { Predicate } from "effect";
import type { LfElementRecord } from "../source/html";
import { collapse } from "../source/passages";
import type { SourceReading } from "../source/reading";
import {
  GOAL_ATTRIBUTE,
  type RegistryObject,
  kindsDeclaring,
  verbWriters,
} from "../source/registry";
import { sessionKey } from "../storage/state-home";
import type { EventRecord } from "./events";
import { type AdmissionFinding, makeFinding } from "./findings";
import {
  type PageReading,
  type ThreadMarkupReading,
  pageReading,
  threadMarkupReading,
} from "./projection";
import {
  type DocumentReading,
  type QuestionRecord,
  applyTaskGates,
  readDocument,
  threadQuestionReadings,
} from "./questions";
import {
  type Actor,
  type RecordCollection,
  type WorkRecord,
  answered,
  collection,
  ended,
  eventReference,
  isOpen,
  leading,
  on,
} from "./standing";
import {
  type FoldedThread,
  type ThreadStructure,
  buildThreads,
  contentVersion,
  coordinateKey,
  eventCoordinate,
  eventThreads,
  exchange,
  isAnswer,
  settle,
  threadMemberships,
  threadNames,
  threadStructure,
  turnMessage,
  unsent,
} from "./threads";

// ============================================================================
// Tasks (`src/leaf/records/tasks.py`)
// ============================================================================

const TERMINAL_STATES: ReadonlySet<string> = new Set(["done", "failed", "dropped"]);

export type TaskSubject =
  | { readonly kind: "page" }
  | { readonly kind: "thread"; readonly id: string }
  | { readonly kind: "widget"; readonly id: string }
  | { readonly kind: "element"; readonly id: string };

interface RunningStart {
  readonly id: string;
  readonly item: string;
  readonly text: string;
  readonly seq: number;
  readonly ts: string;
  readonly agent: string | null;
  readonly session: string | null;
  readonly turn: string | null;
}

export interface OwnTaskRecord extends WorkRecord {
  readonly source: {
    readonly kind: "task";
    readonly id: string;
    readonly subject: TaskSubject;
  };
  readonly waiting_on: string | null;
  readonly gates: ReadonlyArray<string>;
  readonly start: RunningStart | null;
  readonly seq: number;
  readonly ts: string;
  readonly agent: string | null;
  readonly session: string | null;
  readonly revision: number | null;
  readonly leading?: string | null;
  readonly steps?: ReadonlyArray<string>;
}

export interface UpdateTaskRecord extends WorkRecord {
  readonly source: {
    readonly kind: "update";
    readonly id: string;
    readonly subject: TaskSubject;
  };
  readonly taken_in: boolean;
  readonly workflow: string | null;
}

export type AnswerAddress =
  | { readonly kind: "status"; readonly action: string; readonly ref?: string }
  | {
      readonly kind: "reply";
      readonly parent: string;
      readonly responds: string;
      readonly ref?: string;
    };

export const taskFields = (
  state: string | null,
  text: string | null,
  gates: ReadonlyArray<string> | null,
): Record<string, unknown> => {
  const fields: Record<string, unknown> = {};
  if (state !== null) fields["state"] = state;
  if (text !== null) {
    if (state === "on_hold") {
      fields["waiting_on"] = collapse(text);
    } else {
      fields["detail"] = text;
    }
  }
  if (gates !== null && gates.length > 0) {
    fields["gates"] = [...gates];
  }
  return fields;
};

const opensOwnTask = (event: Readonly<Record<string, unknown>>): boolean =>
  event["kind"] === "task" ||
  (event["kind"] === "reply" && Object.hasOwn(event, "task"));

const ownTaskReading = (
  event: EventRecord,
  threads: Readonly<Record<string, string>>,
): EventRecord | null => {
  if (!opensOwnTask(event)) return null;
  if (event["kind"] === "task") return event;
  const { task, ...rest } = event;
  const taskObj = Predicate.isObject(task) ? (task as Record<string, unknown>) : {};
  return {
    ...rest,
    kind: "task",
    subject: { kind: "thread", id: threads[String(event["id"])] ?? "" },
    ...taskObj,
  } as EventRecord;
};

export const startReading = (event: EventRecord): EventRecord | null => {
  if (event["kind"] === "start") return event;
  if (event["kind"] === "reply" && Object.hasOwn(event, "start")) {
    const startObj = Predicate.isObject(event["start"])
      ? (event["start"] as Record<string, unknown>)
      : {};
    return { ...event, kind: "start", ...startObj } as EventRecord;
  }
  return null;
};

const itemStarts = (
  events: ReadonlyArray<EventRecord>,
): Record<string, EventRecord> => {
  const starts: Record<string, EventRecord> = {};
  for (const event of events) {
    const start = startReading(event);
    if (start !== null) {
      starts[String(start["item"])] = start;
    } else if (event["kind"] === "task_status") {
      delete starts[String(event["item"])];
    } else if (event["kind"] === "handover") {
      for (const key of Object.keys(starts)) {
        delete starts[key];
      }
    }
  }
  return starts;
};

export const lastStart = (
  events: ReadonlyArray<EventRecord>,
  session: string | null | undefined,
): string | null => {
  const wanted = session ?? null;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    const evSession = Predicate.isString(event["session"]) ? event["session"] : null;
    if (evSession === wanted && startReading(event) !== null) {
      return Predicate.isString(event["ts"]) ? event["ts"] : null;
    }
  }
  return null;
};

const runningStart = (start: EventRecord): RunningStart => ({
  id: String(start["id"]),
  item: String(start["item"]),
  text: String(start["text"]),
  seq: start.seq,
  ts: String(start["ts"]),
  agent: Predicate.isString(start["agent"]) ? start["agent"] : null,
  session: Predicate.isString(start["session"]) ? start["session"] : null,
  turn: Predicate.isString(start["turn"]) ? start["turn"] : null,
});

const updateTask = (
  source: string,
  subject: TaskSubject,
  thread: string | null,
  message: string | null,
  options: {
    readonly nextActor: Actor;
    readonly answer?: EventRecord | null;
  },
): UpdateTaskRecord => {
  const answer = options.answer ?? null;
  const target = "id" in subject ? subject.id : null;
  return {
    id: source,
    source: { kind: "update", id: source, subject },
    thread,
    message,
    prompt: { text: null, target },
    answer: answer !== null ? { value: null, event: eventReference(answer) } : null,
    end: null,
    ...(answer !== null ? ended("done") : on(options.nextActor)),
    taken_in: answer !== null,
    workflow: null,
  };
};

export const answerAddress = (record: UpdateTaskRecord): AnswerAddress => {
  const source = record.source;
  if (record.thread === null) {
    return { kind: "status", action: source.id };
  }
  return {
    kind: "reply",
    parent:
      source.subject.kind === "thread"
        ? (record.message ?? record.thread)
        : record.thread,
    responds: source.id,
  };
};

/** Exact Python `urllib.parse.quote(s, safe="/")` UTF-8 percent-encoding. */
const utf8Encoder = new TextEncoder();
const isPythonQuoteSafe = (byte: number): boolean =>
  (byte >= 0x41 && byte <= 0x5a) || // A-Z
  (byte >= 0x61 && byte <= 0x7a) || // a-z
  (byte >= 0x30 && byte <= 0x39) || // 0-9
  byte === 0x2d || // -
  byte === 0x2e || // .
  byte === 0x5f || // _
  byte === 0x7e || // ~
  byte === 0x2f; // /

const quotePath = (value: string): string => {
  const bytes = utf8Encoder.encode(value);
  let out = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    const b = bytes[i]!;
    if (isPythonQuoteSafe(b)) {
      out += String.fromCharCode(b);
    } else {
      out += `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  return out;
};

export const ANSWER_REF = /([^:]+):([0-9a-f]{8}):(.+)/;

export const answerRef = (
  pageDir: string,
  inputId: string,
  owner: string | null | undefined,
): string => `${inputId}:${sessionKey(owner ?? "").slice(0, 8)}:${quotePath(pageDir)}`;

const makeTaskEnd = (
  event: EventRecord,
  detail: string | null,
): Readonly<Record<string, unknown>> => ({
  detail,
  event: {
    id: event["id"],
    seq: event.seq,
    ts: event["ts"],
    author: event["author"],
  },
});

interface MutableOwnTask {
  id: string;
  source: {
    readonly kind: "task";
    readonly id: string;
    readonly subject: TaskSubject;
  };
  thread: string | null;
  message: string | null;
  prompt: { readonly text: string | null; readonly target: string | null };
  answer: Readonly<Record<string, unknown>> | null;
  end: Readonly<Record<string, unknown>> | null;
  next_actor: Actor;
  state: "waiting" | "running" | "stalled" | "later" | "on_hold" | "ended";
  reason: string | null;
  outcome: "done" | "failed" | "dropped" | null;
  waiting_on: string | null;
  gates: Array<string>;
  start: RunningStart | null;
  seq: number;
  ts: string;
  agent: string | null;
  session: string | null;
  revision: number | null;
  [key: string]: unknown;
}

export class TaskReading {
  readonly events: ReadonlyArray<EventRecord>;
  private _starts: Record<string, EventRecord> | undefined;
  private _ownTasks: ReadonlyArray<OwnTaskRecord> | undefined;

  constructor(events: ReadonlyArray<EventRecord>) {
    this.events = events;
  }

  get starts(): Readonly<Record<string, EventRecord>> {
    if (this._starts === undefined) {
      this._starts = itemStarts(this.events);
    }
    return this._starts;
  }

  get ownTasks(): ReadonlyArray<OwnTaskRecord> {
    if (this._ownTasks !== undefined) return this._ownTasks;
    const ownTasks = new Map<string, MutableOwnTask>();
    const threads = threadNames(this.events);
    const activeStarts = this.starts;

    for (const event of this.events) {
      const opened = ownTaskReading(event, threads);
      if (opened !== null) {
        const identity = String(opened["id"]);
        const subject = opened["subject"] as TaskSubject;
        const start = activeStarts[identity];
        ownTasks.set(identity, {
          id: identity,
          source: { kind: "task", id: identity, subject },
          thread: subject.kind === "thread" ? subject.id : null,
          message: null,
          prompt: {
            text: Predicate.isString(opened["title"]) ? opened["title"] : null,
            target: "id" in subject ? subject.id : null,
          },
          answer: null,
          end: null,
          ...on("agent"),
          state: Predicate.isString(opened["state"])
            ? (opened["state"] as MutableOwnTask["state"])
            : "waiting",
          waiting_on: Predicate.isString(opened["waiting_on"])
            ? opened["waiting_on"]
            : null,
          gates: Array.isArray(opened["gates"])
            ? [...(opened["gates"] as ReadonlyArray<string>)]
            : [],
          start: start !== undefined ? runningStart(start) : null,
          seq: opened.seq,
          ts: String(opened["ts"]),
          agent: Predicate.isString(opened["agent"]) ? opened["agent"] : null,
          session: Predicate.isString(opened["session"]) ? opened["session"] : null,
          revision: Predicate.isNumber(opened["revision"]) ? opened["revision"] : null,
        });
        continue;
      }

      const start = startReading(event);
      if (start !== null) {
        const identity = String(start["item"]);
        const task = ownTasks.get(identity);
        if (task !== undefined) {
          task.state = "waiting";
          task.waiting_on = null;
        }
        continue;
      }

      if (event["kind"] === "task_status") {
        const identity = String(event["item"]);
        const task = ownTasks.get(identity);
        if (task !== undefined) {
          const target = String(event["state"]);
          task.waiting_on = Predicate.isString(event["waiting_on"])
            ? event["waiting_on"]
            : null;
          if (TERMINAL_STATES.has(target)) {
            Object.assign(task, ended(target as "done" | "failed" | "dropped"));
            task.end = makeTaskEnd(
              event,
              Predicate.isString(event["detail"]) ? event["detail"] : null,
            );
          } else {
            task.state = target as MutableOwnTask["state"];
            if (Object.hasOwn(event, "gates") && Array.isArray(event["gates"])) {
              task.gates = [...(event["gates"] as ReadonlyArray<string>)];
            }
          }
        }
      }
    }

    this._ownTasks = [...ownTasks.values()];
    return this._ownTasks;
  }

  get openOwnTasks(): ReadonlyArray<OwnTaskRecord> {
    return this.ownTasks.filter((task) => isOpen(task));
  }
}

export const ownTaskIds = (events: ReadonlyArray<EventRecord>): Set<string> => {
  const ids = new Set<string>();
  for (const event of events) {
    if (opensOwnTask(event) && Predicate.isString(event["id"])) {
      ids.add(event["id"]);
    }
  }
  return ids;
};

// ============================================================================
// Goals (`src/leaf/records/goals.py`)
// ============================================================================

export const parentTaskError = (
  event: Readonly<Record<string, unknown>>,
  log: TaskReading,
): AdmissionFinding | null => {
  const parent = event["parent_task"];
  if (parent === undefined || parent === null) return null;
  if (log.ownTasks.some((task) => task.id === parent)) return null;
  return makeFinding("unknown-parent-task", { parent });
};

export const goalSteps = (
  events: ReadonlyArray<EventRecord>,
  questions: ReadonlyArray<QuestionRecord>,
  widgets: Readonly<Record<string, LfElementRecord>>,
): Record<string, Array<string>> => {
  const asked = new Map<string, Array<string>>();
  const named: Array<readonly [string, string]> = [];

  for (const question of questions) {
    const source = question.source;
    let message = question.message;
    if (source.kind === "message") {
      message = source.id;
    } else {
      const widget = widgets[source.id];
      const goal = widget?.attrs[GOAL_ATTRIBUTE];
      if (goal !== undefined && goal.length > 0) {
        named.push([goal, question.id]);
        continue;
      }
    }
    if (message !== null) {
      let list = asked.get(message);
      if (list === undefined) {
        list = [];
        asked.set(message, list);
      }
      list.push(question.id);
    }
  }

  const steps: Record<string, Array<string>> = {};
  for (const event of events) {
    if (
      Object.hasOwn(event, "parent_task") &&
      Predicate.isString(event["parent_task"])
    ) {
      const parentTask = event["parent_task"];
      const id = String(event["id"]);
      let list = steps[parentTask];
      if (list === undefined) {
        list = [];
        steps[parentTask] = list;
      }
      if (opensOwnTask(event)) list.push(id);
      const fromMsg = asked.get(id);
      if (fromMsg !== undefined) list.push(...fromMsg);
    }
  }
  for (const [goal, questionId] of named) {
    let list = steps[goal];
    if (list === undefined) {
      list = [];
      steps[goal] = list;
    }
    list.push(questionId);
  }
  return steps;
};

/**
 * The id of the record under each open goal that speaks for it, for each one
 * that doesn't speak for itself (`goals.goal_leads`).
 *
 * Uses post-order DFS over the acyclic goal DAG so results are invariant even
 * when 8-char hex task ids consist solely of decimal digits (which JS object
 * enumeration orders ahead of non-numeric keys).
 */
export const goalLeads = (
  steps: Readonly<Record<string, ReadonlyArray<string>>>,
  records: ReadonlyArray<WorkRecord>,
): Record<string, string> => {
  const speaks = new Map<string, WorkRecord>();
  for (const record of records) {
    speaks.set(record.id, record);
  }
  const leads: Record<string, string> = {};
  const visited = new Set<string>();

  const visit = (goal: string): void => {
    if (visited.has(goal)) return;
    visited.add(goal);
    const under = steps[goal];
    if (under === undefined) return;
    for (const child of under) {
      if (Object.hasOwn(steps, child)) visit(child);
    }
    const own = speaks.get(goal);
    const candidates: Array<WorkRecord> = [];
    if (own !== undefined) candidates.push(own);
    for (const each of under) {
      const candidate = speaks.get(each);
      if (candidate !== undefined) candidates.push(candidate);
    }
    const lead = leading(candidates);
    if (lead === null) return;
    speaks.set(goal, lead);
    if (own !== undefined && lead !== own) {
      leads[goal] = lead.id;
    }
  };

  for (const goal of Object.keys(steps)) {
    visit(goal);
  }
  return leads;
};

export const waitsOnStep = (
  record: Readonly<{ readonly state: string; readonly leading?: unknown }>,
): boolean =>
  record.state === "waiting" && record.leading !== undefined && record.leading !== null;

// ============================================================================
// Read state (`src/leaf/records/read_state.py`)
// ============================================================================

const userMessageContent = (event: Readonly<Record<string, unknown>>): boolean =>
  Predicate.isString(event["kind"]) &&
  kindsDeclaring("message").has(event["kind"]) &&
  event["author"] === "agent" &&
  !event["no_reply"];

const contentVersions = (
  events: ReadonlyArray<EventRecord>,
): Map<string, Set<string>> => {
  const versions = new Map<string, Set<string>>();
  for (const event of events) {
    if (userMessageContent(event)) {
      const id = String(event["id"]);
      versions.set(id, new Set([id]));
    }
  }
  for (const event of events) {
    if (event["kind"] === "edit") {
      const set = versions.get(String(event["message"]));
      if (set !== undefined) {
        set.add(String(event["id"]));
      }
    }
  }
  return versions;
};

export const readContractError = (
  event: Readonly<Record<string, unknown>>,
  events: ReadonlyArray<EventRecord>,
): AdmissionFinding | null => {
  if (event["kind"] !== "read") return null;
  const versions = contentVersions(events);
  const items = Array.isArray(event["messages"])
    ? (event["messages"] as ReadonlyArray<Readonly<Record<string, unknown>>>)
    : [];
  for (const item of items) {
    const allowed = versions.get(String(item["message"]));
    if (allowed === undefined || !allowed.has(String(item["version"]))) {
      return makeFinding("unknown-content-version", { ...item });
    }
  }
  return null;
};

export const unreadContent = (
  events: ReadonlyArray<EventRecord>,
  threads: Readonly<Record<string, FoldedThread>>,
  reading: ThreadMarkupReading,
): Record<string, Record<string, string>> => {
  const marked = new Set<string>();
  const latestMove = new Map<string, number>();
  const withdrawn = reading.structure.withdrawn;

  for (const event of events) {
    if (event["kind"] === "read") {
      const items = Array.isArray(event["messages"])
        ? (event["messages"] as ReadonlyArray<Readonly<Record<string, unknown>>>)
        : [];
      for (const item of items) {
        marked.add(`${String(item["message"])}\0${String(item["version"])}`);
      }
      continue;
    }
    if (event["author"] !== "user" || withdrawn.has(String(event["id"]))) {
      continue;
    }
    for (const threadId of eventThreads(
      event,
      reading.threadByName,
      reading.threadByWidget,
    )) {
      latestMove.set(threadId, event.seq);
    }
  }

  const unread: Record<string, Record<string, string>> = {};
  for (const [threadId, thread] of Object.entries(threads)) {
    const moved = latestMove.get(threadId) ?? 0;
    const perThread: Record<string, string> = {};
    for (const message of thread.msgs) {
      if (!userMessageContent(message) || message["ephemeral"]) continue;
      const edited = Predicate.isObject(message["edited"])
        ? (message["edited"] as Record<string, unknown>)
        : undefined;
      const effectiveSeq =
        edited !== undefined && Predicate.isNumber(edited["seq"])
          ? edited["seq"]
          : message.seq;
      if (effectiveSeq <= moved) continue;
      const version = contentVersion(message);
      const msgId = String(message["id"]);
      if (!marked.has(`${msgId}\0${version}`)) {
        perThread[msgId] = version;
      }
    }
    unread[threadId] = perThread;
  }
  return unread;
};

export const seenRevision = (
  events: ReadonlyArray<EventRecord>,
  before = Infinity,
): number | null => {
  let latest: number | null = null;
  for (const event of events) {
    if (
      event["kind"] === "seen" &&
      Predicate.isNumber(event["revision"]) &&
      event["revision"] < before
    ) {
      if (latest === null || event["revision"] > latest) {
        latest = event["revision"];
      }
    }
  }
  return latest;
};

// ============================================================================
// Workflows (`src/leaf/records/workflows.py`)
// ============================================================================

export interface WorkflowStartEntry {
  readonly item: unknown;
  readonly session: unknown;
  readonly turn: unknown;
  readonly seq: unknown;
  readonly ts: unknown;
  readonly text: unknown;
}

export interface WorkflowEvidence {
  readonly id: string;
  readonly input: string;
  readonly message: string | null;
  readonly seq: number;
  readonly revision: number | null;
  readonly subject: TaskSubject;
  readonly coordinate: ReadonlyArray<string>;
  readonly task: string | null;
  readonly pickup: "opened" | "queued" | null;
  readonly ts: string | null;
  readonly delivery_seq: number | null;
  readonly delivery_session: string | null;
  readonly delivery_turn: string | null;
  readonly handed_seq: number | null;
  readonly detail: string | null;
  readonly detail_seq: number | null;
  readonly agent: string | null;
  readonly session: string | null;
  readonly failure: { readonly id: string; readonly attempt: string | null } | null;
  readonly handed_back: boolean;
  readonly start: EventRecord | RunningStart | null;
  readonly started_by: ReadonlyArray<WorkflowStartEntry>;
}

export interface Handover {
  readonly records: RecordCollection<UpdateTaskRecord>;
  readonly workflows: ReadonlyArray<WorkflowEvidence>;
  readonly newest: Readonly<Record<string, number>>;
}

const sameSubject = (a: TaskSubject, b: TaskSubject): boolean => {
  if (a.kind !== b.kind) return false;
  if (a.kind === "page") return true;
  return a.id === (b as { readonly id: string }).id;
};

export interface AttentionReading {
  readonly requests: ReadonlyArray<string>;
  readonly questions: ReadonlyArray<string>;
  readonly answers: ReadonlyArray<string>;
  readonly work: ReadonlyArray<{
    readonly id: string;
    readonly inputs: ReadonlyArray<string>;
  }>;
}

export const attentionReading = (work: WorkReading): AttentionReading => {
  const page = work.page;
  const thread = work.thread;
  const inHand: Array<readonly [string, TaskSubject]> = [];
  for (const item of work.workflows) {
    if (item.start !== null) inHand.push([item.id, item.subject]);
  }
  for (const task of work.log.openOwnTasks) {
    if (task.source.subject.kind !== "page") {
      inHand.push([task.id, task.source.subject]);
    }
  }

  const inputs: Array<readonly [EventRecord, Readonly<Record<string, unknown>>]> = [];
  const projections =
    page !== null ? [page.projection, thread.projection] : [thread.projection];
  for (const projection of projections) {
    for (const { event: source, spec } of projection.actions.values()) {
      if (source["author"] === "user" && !unsent(source)) {
        inputs.push([source, spec as unknown as Readonly<Record<string, unknown>>]);
      }
    }
  }

  return {
    requests: inputs
      .filter(([, spec]) => Boolean(spec["attention"]))
      .map(([source]) => String(source["id"])),
    questions: work.questions.unanswered
      .filter((item) => item.next_actor !== null)
      .map((item) => item.id),
    answers: work.updates.all
      .filter((record) => record.next_actor === "agent")
      .map((record) => record.id),
    work: inHand.map(([identity, subject]) => ({
      id: identity,
      inputs: inputs
        .filter(([source]) => {
          const widget = String(source["widget"]);
          const threadId = thread.threadByWidget[widget];
          return (
            sameSubject(subject, { kind: "widget", id: widget }) ||
            (threadId !== undefined &&
              sameSubject(subject, { kind: "thread", id: threadId }))
          );
        })
        .map(([source]) => String(source["id"])),
    })),
  };
};

export const agentInputs = (work: WorkReading): Set<string> => {
  const records = new Map<string, UpdateTaskRecord>();
  for (const record of work.updates.all) {
    records.set(record.id, record);
  }
  const out = new Set<string>();
  for (const item of work.workflows) {
    if (item.task === null || records.get(item.task)?.next_actor !== "user") {
      out.add(item.input);
    }
  }
  return out;
};

const pageActionClocks = (
  events: ReadonlyArray<EventRecord>,
  byId: ReadonlyMap<string, EventRecord>,
): readonly [Map<string, number>, Map<string, number>] => {
  const coordSeq = new Map<string, number>();
  const settledWidgetSeq = new Map<string, number>();

  for (const event of events) {
    const kind = event["kind"];
    if (kind === "task_status" && event["state"] === "done") {
      const action = byId.get(String(event["item"]));
      if (
        action !== undefined &&
        action["kind"] === "action" &&
        Predicate.isObject(action["meaning"]) &&
        (action["meaning"] as Record<string, unknown>)["scope"] === "page"
      ) {
        settledWidgetSeq.set(String(action["widget"]), event.seq);
      }
      continue;
    }
    const action = kind === "undo" ? byId.get(String(event["undoes"])) : event;
    if (
      action !== undefined &&
      action["kind"] === "action" &&
      action["author"] === "user" &&
      Predicate.isObject(action["meaning"]) &&
      (action["meaning"] as Record<string, unknown>)["scope"] === "page"
    ) {
      coordSeq.set(coordinateKey(eventCoordinate(action)), event.seq);
    }
  }
  return [coordSeq, settledWidgetSeq];
};

const pageActionUnsettled = (
  source: EventRecord,
  coordSeq: ReadonlyMap<string, number>,
  settledWidgetSeq: ReadonlyMap<string, number>,
): boolean =>
  (coordSeq.get(coordinateKey(eventCoordinate(source))) ?? 0) >
  (settledWidgetSeq.get(String(source["widget"])) ?? 0);

export const pageActionBatches = (work: WorkReading): Record<string, string> => {
  const pageRecords = new Map<string, string>();
  for (const record of work.updates.all) {
    if (record.thread === null) {
      pageRecords.set(record.id, record.source.id);
    }
  }
  const batches: Record<string, string> = {};
  for (const wf of work.workflows) {
    if (wf.task !== null) {
      const head = pageRecords.get(wf.task);
      if (head !== undefined) {
        batches[wf.id] = head;
      }
    }
  }
  return batches;
};

const handedOver = (params: {
  readonly threads: Readonly<Record<string, FoldedThread>>;
  readonly threadReading: ThreadMarkupReading | null;
  readonly page: PageReading | null;
  readonly events: ReadonlyArray<EventRecord>;
  readonly taskReading: TaskReading;
  readonly questions: RecordCollection<QuestionRecord>;
}): Handover => {
  const { threads, threadReading, page, events, taskReading, questions } = params;
  const deliveries = new Map<string, Record<string, EventRecord>>();
  const first = new Map<string, EventRecord>();

  for (const event of events) {
    if (event["kind"] !== "pickup") continue;
    const phase = String(event["phase"]);
    const ids = Array.isArray(event["events"])
      ? (event["events"] as ReadonlyArray<string>)
      : [];
    for (const eventId of ids) {
      let byPhase = deliveries.get(eventId);
      if (byPhase === undefined) {
        byPhase = {};
        deliveries.set(eventId, byPhase);
      }
      byPhase[phase] = event;
      if (phase !== "failed" && !first.has(eventId)) {
        first.set(eventId, event);
      }
    }
  }

  const widgetStarts = new Map<string, RunningStart>();
  for (const task of taskReading.openOwnTasks) {
    const subject = task.source.subject;
    if (task.start !== null && subject.kind === "widget") {
      const existing = widgetStarts.get(subject.id);
      if (existing === undefined || task.start.seq > existing.seq) {
        widgetStarts.set(subject.id, task.start);
      }
    }
  }

  const byId = new Map<string, EventRecord>();
  for (const event of events) {
    if (Predicate.isString(event["id"])) byId.set(event["id"], event);
  }
  const holdingMessage =
    threadReading !== null ? threadReading.structure.messageByWidget : {};
  const records = new Map<string, UpdateTaskRecord>();
  const workflows: Array<WorkflowEvidence> = [];
  const writers = verbWriters();

  const subjectOf = (source: EventRecord, thread: string | null): TaskSubject => {
    if (Predicate.isString(source["kind"]) && Object.hasOwn(writers, source["kind"])) {
      return { kind: "widget", id: String(source["widget"]) };
    }
    return { kind: "thread", id: thread ?? "" };
  };

  const publish = (
    source: EventRecord,
    thread: string | null,
    actor: Actor,
    answer: EventRecord | null = null,
  ): string => {
    const subject = subjectOf(source, thread);
    const message =
      subject.kind === "thread"
        ? turnMessage(source)
        : thread !== null && "id" in subject
          ? (holdingMessage[subject.id] ?? null)
          : null;
    const id = String(source["id"]);
    const record = updateTask(id, subject, thread, message, {
      nextActor: actor,
      answer,
    });
    records.set(id, record);
    return record.id;
  };

  const buildWorkflow = (
    source: EventRecord,
    thread: string | null = null,
    task: string | null = null,
    failure: EventRecord | null = null,
  ): WorkflowEvidence => {
    const target = subjectOf(source, thread);
    const sourceId = String(source["id"]);
    const delivery = deliveries.get(sourceId) ?? {};
    const opened = delivery["opened"];
    const queued = delivery["queued"];
    const pickup = opened ?? queued;
    let start: EventRecord | RunningStart | null = taskReading.starts[sourceId] ?? null;
    const handed = first.get(sourceId);
    if (start === null && target.kind === "widget") {
      const held = widgetStarts.get(target.id);
      const delivered = handed !== undefined ? handed.seq : source.seq;
      if (held !== undefined && held.seq >= delivered) {
        start = held;
      }
    }
    if (failure !== null) {
      start = null;
    }
    const authorRec: Readonly<Record<string, unknown>> =
      failure ?? (start as Readonly<Record<string, unknown>> | null) ?? {};
    const tsSource = failure ?? pickup ?? source;

    return {
      id: sourceId,
      input: sourceId,
      message: target.kind === "thread" ? turnMessage(source) : null,
      seq: source.seq,
      revision: Predicate.isNumber(source["revision"]) ? source["revision"] : null,
      subject: target,
      coordinate:
        target.kind === "widget"
          ? [...eventCoordinate(source)]
          : ["thread", thread ?? ""],
      task,
      pickup: opened !== undefined ? "opened" : queued !== undefined ? "queued" : null,
      ts: Predicate.isString(tsSource["ts"]) ? tsSource["ts"] : null,
      delivery_seq: pickup !== undefined ? pickup.seq : null,
      delivery_session:
        pickup !== undefined && Predicate.isString(pickup["session"])
          ? pickup["session"]
          : null,
      delivery_turn:
        pickup !== undefined && Predicate.isString(pickup["turn"])
          ? pickup["turn"]
          : null,
      handed_seq: handed !== undefined ? handed.seq : null,
      detail:
        start !== null && Predicate.isString(start["text"]) ? start["text"] : null,
      detail_seq: start !== null ? start.seq : null,
      agent: Predicate.isString(authorRec["agent"]) ? authorRec["agent"] : null,
      session: Predicate.isString(authorRec["session"]) ? authorRec["session"] : null,
      failure:
        failure !== null
          ? {
              id: String(failure["id"]),
              attempt: Predicate.isString(failure["attempt"])
                ? failure["attempt"]
                : null,
            }
          : null,
      handed_back: failure !== null,
      start,
      started_by:
        start !== null
          ? [
              {
                item: start["item"] ?? null,
                session: start["session"] ?? null,
                turn: start["turn"] ?? null,
                seq: start.seq ?? null,
                ts: start["ts"] ?? null,
                text: start["text"] ?? null,
              },
            ]
          : [],
    };
  };

  const addBatch = (
    sources: ReadonlyArray<EventRecord>,
    thread: string | null = null,
    failure: EventRecord | null = null,
  ): void => {
    const address =
      failure !== null && thread !== null
        ? byId.get(String(failure["responds"]))!
        : sources[sources.length - 1]!;
    const taskId = publish(address, thread, failure !== null ? "user" : "agent");
    for (const source of sources) {
      workflows.push(buildWorkflow(source, thread, taskId, failure));
    }
  };

  const widgetQuestions = new Map<string, QuestionRecord>();
  for (const item of questions.all) {
    if (item.source.kind === "widget") {
      widgetQuestions.set(item.source.id, item);
    }
  }

  const actions = new Map<
    string,
    readonly [EventRecord, Readonly<Record<string, unknown>>, boolean]
  >();
  for (const doc of [page, threadReading]) {
    if (doc === null) continue;
    const isPage = doc === page;
    for (const [coordKey, { event: source, spec }] of doc.projection.actions) {
      if (source["author"] !== "user" || unsent(source)) continue;
      const parts = coordKey.split("\0");
      const key = `${parts[0]}\0${parts[1]}`;
      const prev = actions.get(key);
      if (prev === undefined || source.seq > prev[0].seq) {
        actions.set(key, [
          source,
          spec as unknown as Readonly<Record<string, unknown>>,
          isPage,
        ]);
      }
    }
  }

  const stamped = new Set<string>();
  let latestRev = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event["kind"] === "version" && Predicate.isNumber(event["revision"])) {
      latestRev = Math.max(latestRev, event["revision"]);
    } else if (
      event["kind"] === "action" &&
      Predicate.isNumber(event["revision"]) &&
      latestRev > event["revision"]
    ) {
      stamped.add(String(event["id"]));
    }
  }

  const [coordSeq, settledWidgetSeq] = pageActionClocks(events, byId);
  const owedPage = new Map<string, Array<EventRecord>>();
  const inThread = new Map<
    string | undefined,
    Array<readonly [EventRecord, boolean]>
  >();

  for (const [source, spec, onPage] of actions.values()) {
    const widget = String(source["widget"]);
    const item = widgetQuestions.get(widget);
    if (item !== undefined && isOpen(item)) continue;
    const owed = item !== undefined && answered(item);
    if (!onPage) {
      const threadId = threadReading?.threadByWidget[widget];
      let list = inThread.get(threadId);
      if (list === undefined) {
        list = [];
        inThread.set(threadId, list);
      }
      list.push([source, owed]);
      continue;
    }
    const unit = String((source["meaning"] as Record<string, unknown>)["unit"]);
    const byIdPage = page!.document.byId;
    if (!(unit in byIdPage) && !owed && spec["record"]) continue;
    if (owed) {
      if (pageActionUnsettled(source, coordSeq, settledWidgetSeq)) {
        let list = owedPage.get(widget);
        if (list === undefined) {
          list = [];
          owedPage.set(widget, list);
        }
        list.push(source);
      }
    } else if (widget in byIdPage && !stamped.has(String(source["id"]))) {
      workflows.push(buildWorkflow(source));
    }
  }

  for (const waiting of owedPage.values()) {
    waiting.sort((a, b) => a.seq - b.seq);
    const address = waiting[waiting.length - 1]!;
    let gaveUp: EventRecord | null =
      deliveries.get(String(address["id"]))?.["failed"] ?? null;
    if (
      gaveUp !== null &&
      gaveUp.seq < (coordSeq.get(coordinateKey(eventCoordinate(address))) ?? 0)
    ) {
      gaveUp = null;
    }
    addBatch(waiting, null, gaveUp);
  }

  const newest: Record<string, number> = {};
  for (const [threadId, thread] of Object.entries(threads)) {
    const walked = settle(thread);
    const inputs = new Map<string, EventRecord>();
    for (const turn of exchange(thread)) {
      if (turn["author"] !== "agent") {
        inputs.set(String(turn["id"]), turn);
      }
    }
    const closing = thread.resolved;
    const closed = closing !== null ? closing.seq : 0;
    const agents = thread.turns.filter((turn) => turn["author"] === "agent");
    let lastMessage = 0;
    for (const turn of agents) {
      if (
        (turn["kind"] === "comment" || turn["kind"] === "reply") &&
        !turn["failure"] &&
        turn.seq > lastMessage
      ) {
        lastMessage = turn.seq;
      }
    }
    for (const [source, owed] of inThread.get(threadId) ?? []) {
      if (owed) {
        inputs.set(String(source["id"]), source);
      } else if (source.seq > closed && source.seq >= lastMessage) {
        workflows.push(buildWorkflow(source, threadId));
      }
    }

    if (inputs.size === 0) continue;
    let maxPlace = 0;
    for (const identity of inputs.keys()) {
      const place = walked.places[identity] ?? 0;
      if (place > maxPlace) maxPlace = place;
    }
    newest[threadId] = maxPlace;

    let maxAgentResponds = 0;
    for (const turn of agents) {
      if (turn["responds"] && turn.seq > maxAgentResponds) {
        maxAgentResponds = turn.seq;
      }
    }
    const superseded = Math.max(closed, maxPlace, maxAgentResponds);

    for (const each of walked.settlements) {
      const response = each.answer;
      const respondsId = Predicate.isString(response["responds"])
        ? response["responds"]
        : "";
      if (response["failure"] && superseded <= response.seq && inputs.has(respondsId)) {
        const failedTurns: Array<EventRecord> = [];
        for (const t of each.turns) {
          const inp = inputs.get(String(t["id"]));
          if (inp !== undefined) failedTurns.push(inp);
        }
        addBatch(failedTurns, threadId, response);
      }
    }

    const answering = thread.answered_by;
    const waiting: Array<EventRecord> = [];
    for (const t of walked.waiting) {
      const inp = inputs.get(String(t["id"]));
      if (
        inp !== undefined &&
        (answering === null || (t["kind"] === "action" && t.seq > answering.seq))
      ) {
        waiting.push(inp);
      }
    }
    if (waiting.length > 0) {
      addBatch(waiting, threadId);
    }
  }

  const threadOf = new Map<string, string>();
  for (const [threadId, thread] of Object.entries(threads)) {
    for (const message of thread.msgs) {
      threadOf.set(String(message["id"]), threadId);
    }
  }
  for (const reply of events) {
    const replyId = String(reply["id"]);
    const responds = Predicate.isString(reply["responds"]) ? reply["responds"] : "";
    if (
      !isAnswer(reply) ||
      reply["no_reply"] ||
      Object.hasOwn(reply, "task") ||
      !threadOf.has(replyId) ||
      records.has(responds)
    ) {
      continue;
    }
    const target = byId.get(responds);
    if (target !== undefined) {
      publish(target, threadOf.get(replyId)!, null, reply);
    }
  }

  const sortedRecords = [...records.values()].sort(
    (a, b) => (byId.get(a.source.id)?.seq ?? 0) - (byId.get(b.source.id)?.seq ?? 0),
  );
  workflows.sort((a, b) =>
    a.seq !== b.seq ? a.seq - b.seq : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );

  return {
    records: collection(sortedRecords),
    workflows,
    newest,
  };
};

// ============================================================================
// WorkReading (`src/leaf/records/work_reading.py`)
// ============================================================================

export class WorkReading {
  readonly events: ReadonlyArray<EventRecord>;
  readonly registry: RegistryObject;
  private readonly _readPage: (() => PageReading) | null;

  private _log: TaskReading | undefined;
  private _structure: ThreadStructure | undefined;
  private _page: PageReading | null | undefined;
  private _within: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  private _threads: Readonly<Record<string, FoldedThread>> | undefined;
  private _thread: ThreadMarkupReading | undefined;
  private _memberships: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  private _threadQuestions: ReadonlyArray<QuestionRecord> | undefined;
  private _questions: RecordCollection<QuestionRecord> | undefined;
  private _document: DocumentReading | null | undefined;
  private _handover: Handover | undefined;
  private _steps: Readonly<Record<string, ReadonlyArray<string>>> | undefined;

  constructor(
    events: ReadonlyArray<EventRecord>,
    registry: RegistryObject,
    readPage: (() => PageReading) | null = null,
  ) {
    this.events = events;
    this.registry = registry;
    this._readPage = readPage;
  }

  get log(): TaskReading {
    if (this._log === undefined) this._log = new TaskReading(this.events);
    return this._log;
  }

  get structure(): ThreadStructure {
    if (this._structure === undefined) {
      this._structure = threadStructure(this.events);
    }
    return this._structure;
  }

  get page(): PageReading | null {
    if (this._page === undefined) {
      this._page = this._readPage !== null ? this._readPage() : null;
    }
    return this._page;
  }

  get within(): Readonly<Record<string, ReadonlyArray<string>>> {
    if (this._within === undefined) {
      this._within = this.page !== null ? this.page.within : {};
    }
    return this._within;
  }

  viewing(page: PageReading): WorkReading {
    if (page === this.page) return this;
    const view = new WorkReading(this.events, page.registry, () => page);
    view._log = this.log;
    view._within = this.within;
    view._structure = this.structure;
    view._threads = this.threads;
    return view;
  }

  get threads(): Readonly<Record<string, FoldedThread>> {
    if (this._threads === undefined) {
      this._threads = buildThreads(this.events, this.within, this.structure);
    }
    return this._threads;
  }

  get thread(): ThreadMarkupReading {
    if (this._thread === undefined) {
      this._thread = threadMarkupReading(this.events, this.registry, this.structure);
    }
    return this._thread;
  }

  get memberships(): Readonly<Record<string, ReadonlyArray<string>>> {
    if (this._memberships === undefined) {
      this._memberships = threadMemberships(
        this.events,
        this.thread.threadByName,
        this.thread.threadByWidget,
        this.within,
      );
    }
    return this._memberships;
  }

  get threadQuestions(): ReadonlyArray<QuestionRecord> {
    if (this._threadQuestions === undefined) {
      this._threadQuestions = threadQuestionReadings(
        this.events,
        this.registry,
        this.threads,
        this.thread,
      );
    }
    return this._threadQuestions;
  }

  get questions(): RecordCollection<QuestionRecord> {
    if (this._questions === undefined) {
      const records = [
        ...(this.document !== null ? this.document.questions : []),
        ...this.threadQuestions,
      ].map((record) => ({ ...record }));
      applyTaskGates(records, this.log.openOwnTasks);
      this._questions = collection(records);
    }
    return this._questions;
  }

  get document(): DocumentReading | null {
    if (this._document === undefined) {
      this._document =
        this.page !== null ? readDocument(this.page, this.threads) : null;
    }
    return this._document;
  }

  private get handover(): Handover {
    if (this._handover === undefined) {
      this._handover = handedOver({
        threads: this.threads,
        threadReading: this.page !== null ? this.thread : null,
        page: this.page,
        events: this.events,
        taskReading: this.log,
        questions: this.questions,
      });
    }
    return this._handover;
  }

  get workflows(): ReadonlyArray<WorkflowEvidence> {
    return this.handover.workflows;
  }

  get updates(): RecordCollection<UpdateTaskRecord> {
    return this.handover.records;
  }

  get newestInputs(): Readonly<Record<string, number>> {
    return this.handover.newest;
  }

  get steps(): Readonly<Record<string, ReadonlyArray<string>>> {
    if (this._steps === undefined) {
      const mergedWidgets: Record<string, LfElementRecord> = {
        ...this.thread.byId,
        ...(this.document !== null ? this.document.document.byId : {}),
      };
      this._steps = goalSteps(this.events, this.questions.all, mergedWidgets);
    }
    return this._steps;
  }
}

/**
 * Pure `WorkReading` factory for one log beside a revision (`work_reading.page_work`),
 * taking a defensive copy of `events` with zero mutable global caches.
 */
export const pageWork = (
  events: ReadonlyArray<EventRecord>,
  source: SourceReading,
  revision: number,
): WorkReading => {
  const snapshot = [...events];
  return new WorkReading(snapshot, source.registry, () =>
    pageReading(source, snapshot, revision),
  );
};
