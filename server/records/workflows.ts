/**
 * Workflows (handovers), attention readings, and `WorkReading` / `pageWork`.
 *
 * Pure TypeScript folds with zero I/O, zero Effect services, zero mutable
 * global `page_memory` caches, and zero in-place mutation of shared readings.
 */
import { Equal } from "effect";
import { turnMessage } from "../../browser/runtime/shared/thread-readings";
import { collection } from "../../browser/runtime/shared/work-status";
import { getOrInsert } from "../platform/util";
import type { LfElementRecord } from "../source/html";
import type { SourceReading } from "../source/reading";
import type { ComposedRegistry } from "../source/registry";
import { type EventMap, type EventRecord, knownInput } from "./events";
import { goalSteps } from "./goals";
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
import type {
  ServedAsk,
  ServedStart,
  ServedWorkflow,
  ServedWorkflowLine,
} from "./served-readings";
import {
  type Actor,
  type DistributiveOmit,
  type RecordCollection,
  answered,
} from "./work-status";
import { type UpdateTaskRecord, TaskReading, updateTask } from "./tasks";
import {
  type FoldedThread,
  type ThreadStructure,
  buildThreads,
  coordinateKey,
  eventCoordinate,
  exchange,
  isAnswer,
  settle,
  threadMemberships,
  threadStructure,
} from "./threads";

/** A user's update handed to the agent, before a session's presence says how it stands. */
export type WorkflowEvidence = DistributiveOmit<
  ServedWorkflow,
  "state" | "reason" | "blocked" | "delivered" | "thread"
> & {
  readonly pickup: "opened" | "queued" | null;
  readonly delivery_failed: boolean;
  readonly start: ServedStart | null;
};

interface Handoff {
  readonly records: RecordCollection<UpdateTaskRecord>;
  readonly asks: ReadonlyArray<ServedAsk>;
  readonly workflows: ReadonlyArray<WorkflowEvidence>;
  readonly newest: ReadonlyMap<string, number>;
  /** The handover of an input that stands on the page, settled or not. */
  readonly of: (input: string) => WorkflowEvidence | null;
}

interface AttentionReading {
  readonly questions: ReadonlyArray<string>;
  readonly answers: ReadonlyArray<string>;
}

export const attentionReading = (work: WorkReading): AttentionReading => ({
  questions: work.questions.unanswered
    .filter((item) => item.next_actor !== null)
    .map((item) => item.id),
  answers: work.updates.all
    .filter((record) => record.next_actor === "agent")
    .map((record) => record.id),
});

export const agentInputs = (work: WorkReading): Set<string> => {
  const records = new Map<string, UpdateTaskRecord>();
  for (const record of work.updates.all) records.set(record.id, record);
  const out = new Set<string>();
  for (const item of work.workflows) {
    if (records.get(item.task)?.next_actor !== "user") out.add(item.input);
  }
  return out;
};

/**
 * For page actions: the latest seq that changed each coordinate, an action or the undo of
 * one; the latest seq at which an undo there withdrew an action the agent knew of, and so
 * may have acted on; and the latest `done` that settled an action there.
 */
const pageActionClocks = (
  events: ReadonlyArray<EventRecord>,
  byId: ReadonlyMap<string, EventRecord>,
): {
  readonly coordSeq: ReadonlyMap<string, number>;
  readonly reopenedSeq: ReadonlyMap<string, number>;
  readonly settled: ReadonlyMap<string, EventRecord>;
} => {
  const coordSeq = new Map<string, number>();
  const reopenedSeq = new Map<string, number>();
  const settled = new Map<string, EventRecord>();
  // A delivery queued before an undo may be read after it, so the whole log says which.
  const known = knownInput(events);

  for (const event of events) {
    if (event.kind === "task_status" && event.state === "done") {
      const action = byId.get(event.item);
      if (action?.kind === "action" && action.meaning.scope === "page") {
        settled.set(coordinateKey(eventCoordinate(action)), event);
      }
      continue;
    }
    const action = event.kind === "undo" ? byId.get(event.undoes) : event;
    if (
      action?.kind === "action" &&
      action.author === "user" &&
      action.meaning.scope === "page"
    ) {
      const coordinate = coordinateKey(eventCoordinate(action));
      coordSeq.set(coordinate, event.seq);
      if (event.kind === "undo" && known.has(action.id)) {
        reopenedSeq.set(coordinate, event.seq);
      }
    }
  }
  return { coordSeq, reopenedSeq, settled };
};

const handedOver = (params: {
  readonly threads: ReadonlyMap<string, FoldedThread>;
  readonly threadReading: ThreadMarkupReading | null;
  readonly page: PageReading | null;
  readonly events: ReadonlyArray<EventRecord>;
  readonly taskReading: TaskReading;
  readonly questions: RecordCollection<QuestionRecord>;
}): Handoff => {
  const { threads, threadReading, page, events, taskReading, questions } = params;
  const deliveries = new Map<string, Map<string, EventMap["delivery"]>>();
  const first = new Map<string, EventMap["delivery"]>();

  for (const event of events) {
    if (event.kind !== "delivery") continue;
    for (const eventId of event.events) {
      getOrInsert(deliveries, eventId, () => new Map()).set(event.phase, event);
      if (event.phase !== "failed" && !first.has(eventId)) first.set(eventId, event);
    }
  }

  const widgetStarts = new Map<string, ServedStart>();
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
  for (const event of events) byId.set(event.id, event);
  const holdingMessage = threadReading?.structure.messageByWidget;
  const records = new Map<string, UpdateTaskRecord>();
  const workflows: Array<WorkflowEvidence> = [];
  const asks: Array<ServedAsk> = [];
  const ask = (
    sources: ReadonlyArray<EventRecord>,
    settled: EventRecord | null | undefined,
    stopped: EventRecord | null = null,
  ): void => {
    if (sources.length === 0) return;
    asks.push({
      events: sources.map((source) => source.id),
      settled: settled?.id ?? null,
      stopped: stopped?.id ?? null,
    });
  };

  const subjectOf = (
    source: EventRecord,
    thread: string | null,
  ):
    | { readonly kind: "widget"; readonly id: string }
    | { readonly kind: "thread"; readonly id: string } =>
    source.kind === "action"
      ? { kind: "widget", id: source.widget }
      : { kind: "thread", id: thread ?? "" };

  const widgetQuestions = new Map<string, QuestionRecord>();
  for (const item of questions.all) {
    if (item.source.kind === "widget") widgetQuestions.set(item.source.id, item);
  }
  const answersQuestion = (source: EventMap["action"]): boolean => {
    const item = widgetQuestions.get(source.widget);
    return item !== undefined && answered(item) && item.answer?.event?.id === source.id;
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
          ? (holdingMessage?.get(subject.id) ?? null)
          : null;
    const record = updateTask(source.id, subject, thread, message, {
      nextActor: actor,
      answer,
      summary:
        thread === null && source.kind === "action" && !answersQuestion(source)
          ? source.summary
          : undefined,
    });
    records.set(source.id, record);
    return record.id;
  };

  const buildWorkflow = (
    source: EventRecord,
    thread: string | null,
    task: string,
    failure: EventRecord | null,
  ): WorkflowEvidence => {
    const target = subjectOf(source, thread);
    const delivery = deliveries.get(source.id);
    const opened = delivery?.get("opened");
    const queued = delivery?.get("queued");
    const pickup = opened ?? queued;
    let start: ServedStart | null = taskReading.starts.get(source.id) ?? null;
    const handed = first.get(source.id);
    if (start === null && target.kind === "widget") {
      const held = widgetStarts.get(target.id);
      const delivered = handed !== undefined ? handed.seq : source.seq;
      if (held !== undefined && held.seq >= delivered) start = held;
    }
    if (failure !== null) start = null;
    const authorRec = failure ?? start;
    const tsSource = failure ?? pickup ?? source;

    const line: ServedWorkflowLine =
      start !== null && start.text !== null
        ? { detail: start.text, detail_seq: start.seq }
        : { detail: null, detail_seq: null };
    const common = {
      ...line,
      id: source.id,
      input: source.id,
      message: target.kind === "thread" ? turnMessage(source) : null,
      seq: source.seq,
      coordinate:
        target.kind === "widget" && source.kind === "action"
          ? [...eventCoordinate(source)]
          : ["thread", thread ?? ""],
      task,
      pickup:
        opened !== undefined
          ? ("opened" as const)
          : queued !== undefined
            ? ("queued" as const)
            : null,
      ts: tsSource.ts ?? null,
      delivery_seq: pickup?.seq ?? null,
      delivery_session: pickup?.session ?? null,
      delivery_turn: pickup?.turn ?? null,
      handed_seq: handed?.seq ?? null,
      agent: authorRec?.agent ?? null,
      session: authorRec?.session ?? null,
      failure: failure !== null ? { id: failure.id } : null,
      delivery_failed: failure !== null,
      start,
      started_by:
        start !== null
          ? [
              {
                item: start.item,
                session: start.session,
                turn: start.turn,
                seq: start.seq,
                ts: start.ts,
                text: start.text,
              },
            ]
          : [],
    };
    return target.kind === "widget"
      ? { ...common, subject: target, revision: source.revision ?? 0 }
      : { ...common, subject: target, revision: source.revision ?? null };
  };

  const addBatch = (
    sources: ReadonlyArray<EventRecord>,
    thread: string | null = null,
    failure: EventRecord | null = null,
  ): void => {
    const address =
      failure !== null && thread !== null
        ? byId.get(failure.responds!)!
        : sources[sources.length - 1]!;
    const taskId = publish(address, thread, failure !== null ? "user" : "agent");
    for (const source of sources) {
      workflows.push(buildWorkflow(source, thread, taskId, failure));
    }
  };

  const { coordSeq, reopenedSeq, settled } = pageActionClocks(events, byId);
  const inThread = new Map<string | undefined, Array<EventMap["action"]>>();

  // The agent owes the press that answered each question, and each press a verb declares
  // work (`task`). One on the page is a task of its own, and one in a message joins its
  // thread's.
  for (const doc of [page, threadReading]) {
    for (const { event: source, spec } of doc?.projection.actions.values() ?? []) {
      if (source.kind !== "action" || source.author !== "user") continue;
      const answers = answersQuestion(source);
      if (spec.task !== true && !answers) continue;
      if (doc !== page) {
        const threadId = threadReading?.threadByWidget.get(source.widget);
        getOrInsert(inThread, threadId, () => []).push(source);
        continue;
      }
      // Settled by a `done` there since it was made. An answer an undo brought back over
      // one the agent knew of is owed again, but work it has done stays done. Keep a
      // settled `task: true` press in `updates` (with `next_actor: null`) so `done` shows it.
      const coordinate = coordinateKey(eventCoordinate(source));
      const since = Math.max(source.seq, (answers && reopenedSeq.get(coordinate)) || 0);
      const settledEvent = settled.get(coordinate);
      if (settledEvent !== undefined && since <= settledEvent.seq) {
        if (spec.task === true && !answers) {
          publish(source, null, null, settledEvent);
        }
        ask([source], settledEvent);
        continue;
      }
      const gaveUp = deliveries.get(source.id)?.get("failed");
      const changed = coordSeq.get(coordinate) ?? 0;
      const failure = gaveUp && gaveUp.seq >= changed ? gaveUp : null;
      addBatch([source], null, failure);
      ask([source], failure);
    }
  }

  const newest = new Map<string, number>();
  for (const [threadId, thread] of threads) {
    const walked = settle(thread);
    const inputs = new Map<string, EventRecord>();
    for (const turn of exchange(thread)) {
      if (turn.author !== "agent") inputs.set(turn.id, turn);
    }
    const closed = thread.resolved?.seq ?? 0;
    const agents = thread.turns.filter((turn) => turn.author === "agent");
    for (const source of inThread.get(threadId) ?? []) inputs.set(source.id, source);

    if (inputs.size === 0) continue;
    let maxPlace = 0;
    for (const identity of inputs.keys()) {
      const place = walked.places.get(identity) ?? 0;
      if (place > maxPlace) maxPlace = place;
    }
    newest.set(threadId, maxPlace);

    let maxAgentResponds = 0;
    for (const turn of agents) {
      if (turn.responds && turn.seq > maxAgentResponds) maxAgentResponds = turn.seq;
    }
    const superseded = Math.max(closed, maxPlace, maxAgentResponds);

    for (const each of walked.settlements) {
      const response = each.answer;
      const respondsId = response.responds ?? "";
      const taken = each.turns.flatMap(({ id }) => inputs.get(id) ?? []);
      ask(taken, response);
      if (response.failure && superseded <= response.seq && inputs.has(respondsId)) {
        addBatch(taken, threadId, response);
      }
    }

    const answering = thread.answered_by;
    const waiting: Array<EventRecord> = [];
    const closedOn: Array<EventRecord> = [];
    for (const t of walked.waiting) {
      const inp = inputs.get(t.id);
      if (inp === undefined) continue;
      const owed = answering === null || (t.kind === "action" && t.seq > answering.seq);
      (owed ? waiting : closedOn).push(inp);
    }
    if (waiting.length > 0) addBatch(waiting, threadId);
    ask(closedOn, answering);
    ask(waiting, null, answering === null ? thread.resolved : null);
  }

  const threadOf = new Map<string, string>();
  for (const [threadId, thread] of threads) {
    for (const message of thread.msgs) threadOf.set(message.id, threadId);
  }
  for (const reply of events) {
    if (
      !isAnswer(reply) ||
      reply.kind !== "reply" ||
      reply.no_reply ||
      reply.task !== undefined ||
      !threadOf.has(reply.id) ||
      reply.responds === undefined ||
      records.has(reply.responds)
    ) {
      continue;
    }
    const target = byId.get(reply.responds);
    if (target !== undefined) publish(target, threadOf.get(reply.id)!, null, reply);
  }

  const sortedRecords = [...records.values()].sort(
    (a, b) => (byId.get(a.source.id)?.seq ?? 0) - (byId.get(b.source.id)?.seq ?? 0),
  );
  workflows.sort((a, b) =>
    a.seq !== b.seq ? a.seq - b.seq : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );

  const standing = new Set(
    [page, threadReading].flatMap((doc) =>
      [...(doc?.projection.actions.values() ?? [])].map(({ event }) => event.id),
    ),
  );
  const of = (input: string): WorkflowEvidence | null => {
    const source = byId.get(input);
    if (source === undefined || source.author !== "user") return null;
    const thread =
      source.kind === "action"
        ? (threadReading?.threadByWidget.get(source.widget) ?? null)
        : (threadOf.get(input) ?? null);
    if (source.kind === "action" ? !standing.has(input) : thread === null) return null;
    if (thread !== null && threads.get(thread)?.resolved) return null;
    return buildWorkflow(source, thread, records.get(input)?.id ?? input, null);
  };

  return { records: collection(sortedRecords), workflows, asks, newest, of };
};

const EMPTY_WITHIN: ReadonlyMap<string, ReadonlyArray<string>> = new Map();

export class WorkReading {
  readonly events: ReadonlyArray<EventRecord>;
  readonly registry: ComposedRegistry;
  private readonly _readPage: (() => PageReading) | null;

  private _log: TaskReading | undefined;
  private _structure: ThreadStructure | undefined;
  private _page: PageReading | null | undefined;
  private _within: ReadonlyMap<string, ReadonlyArray<string>> | undefined;
  private _threads: ReadonlyMap<string, FoldedThread> | undefined;
  private _thread: ThreadMarkupReading | undefined;
  private _memberships: ReadonlyMap<string, ReadonlyArray<string>> | undefined;
  private _threadQuestions: ReadonlyArray<QuestionRecord> | undefined;
  private _questions: RecordCollection<QuestionRecord> | undefined;
  private _document: DocumentReading | null | undefined;
  private _handover: Handoff | undefined;
  private _steps: ReadonlyMap<string, ReadonlyArray<string>> | undefined;

  constructor(
    events: ReadonlyArray<EventRecord>,
    registry: ComposedRegistry,
    readPage: (() => PageReading) | null = null,
  ) {
    this.events = events;
    this.registry = registry;
    this._readPage = readPage;
  }

  get log(): TaskReading {
    return (this._log ??= new TaskReading(this.events));
  }

  get structure(): ThreadStructure {
    return (this._structure ??= threadStructure(this.events));
  }

  get page(): PageReading | null {
    if (this._page === undefined) {
      this._page = this._readPage !== null ? this._readPage() : null;
    }
    return this._page;
  }

  get within(): ReadonlyMap<string, ReadonlyArray<string>> {
    return (this._within ??= this.page !== null ? this.page.within : EMPTY_WITHIN);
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

  get threads(): ReadonlyMap<string, FoldedThread> {
    return (this._threads ??= buildThreads(this.events, this, this.structure));
  }

  get thread(): ThreadMarkupReading {
    return (this._thread ??= threadMarkupReading(
      this.events,
      this.registry,
      this.structure,
    ));
  }

  get memberships(): ReadonlyMap<string, ReadonlyArray<string>> {
    return (this._memberships ??= threadMemberships(
      this.events,
      this.thread.threadByName,
      this.thread.threadByWidget,
      this.within,
    ));
  }

  get threadQuestions(): ReadonlyArray<QuestionRecord> {
    return (this._threadQuestions ??= threadQuestionReadings(
      this.events,
      this.registry,
      this.threads,
      this.thread,
    ));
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

  private get handoff(): Handoff {
    return (this._handover ??= handedOver({
      threads: this.threads,
      threadReading: this.page !== null ? this.thread : null,
      page: this.page,
      events: this.events,
      taskReading: this.log,
      questions: this.questions,
    }));
  }

  get workflows(): ReadonlyArray<WorkflowEvidence> {
    return this.handoff.workflows;
  }

  handoverOf(input: string): WorkflowEvidence | null {
    return this.handoff.of(input);
  }

  get updates(): RecordCollection<UpdateTaskRecord> {
    return this.handoff.records;
  }

  /** Each thing the agent was asked that the log still holds to it, settled or not. */
  get asks(): ReadonlyArray<ServedAsk> {
    return this.handoff.asks;
  }

  /** The place in each thread (`settle`) of its newest input, which a reply answers. */
  get newestInputs(): ReadonlyMap<string, number> {
    return this.handoff.newest;
  }

  get steps(): ReadonlyMap<string, ReadonlyArray<string>> {
    if (this._steps === undefined) {
      const mergedWidgets = new Map<string, LfElementRecord>(this.thread.byId);
      if (this.document !== null) {
        for (const [id, rec] of this.document.document.byId) {
          mergedWidgets.set(id, rec);
        }
      }
      this._steps = goalSteps(this.events, this.questions.all, mergedWidgets);
    }
    return this._steps;
  }
}

interface KeptWork {
  readonly revision: number;
  readonly length: number;
  readonly prior: EventRecord | undefined;
  readonly last: EventRecord | undefined;
  readonly reading: WorkReading;
}
const keptWork = new WeakMap<SourceReading, KeptWork>();

/**
 * Pure `WorkReading` factory for one log beside a revision,
 * taking a defensive copy of `events`. The latest reading of each source is kept, so
 * what a caller works out before it takes the page's log stands once it holds it,
 * unless the log moved (`Presence.readAhead`). The kept reading stands for a log that
 * shares its earlier event objects and whose newest event is equal by value, so
 * admission's reading of the candidate it admits stands for the record read back from
 * the log, and an append costs one fold.
 */
export const pageWork = (
  events: ReadonlyArray<EventRecord>,
  source: SourceReading,
  revision: number,
): WorkReading => {
  const { length } = events;
  const prior = events[length - 2];
  const last = events[length - 1];
  const kept = keptWork.get(source);
  if (
    kept?.revision === revision &&
    kept.length === length &&
    kept.prior === prior &&
    Equal.equals(kept.last, last)
  ) {
    return kept.reading;
  }
  const snapshot = [...events];
  const reading = new WorkReading(snapshot, source.registry, () =>
    pageReading(source, snapshot, revision),
  );
  keptWork.set(source, { revision, length, prior, last, reading });
  return reading;
};
