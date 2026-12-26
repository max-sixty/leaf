/**
 * Workflows (handovers), attention readings, and `WorkReading` / `pageWork`.
 *
 * Pure TypeScript folds with zero I/O, zero Effect services, zero mutable
 * global `page_memory` caches, and zero in-place mutation of shared readings.
 */
import type {
  ServedStart,
  ServedWorkflow,
  ServedWorkflowLine,
} from "../../browser/types/contract";
import type { LfElementRecord } from "../source/html";
import type { SourceReading } from "../source/reading";
import { type ComposedRegistry, type VerbSpec, verbWriters } from "../source/registry";
import { type EventMap, type EventRecord, getOrInsert } from "./events";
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
import {
  type Actor,
  type DistributiveOmit,
  type RecordCollection,
  answered,
  collection,
  isOpen,
} from "./standing";
import {
  type TaskSubject,
  type UpdateTaskRecord,
  TaskReading,
  updateTask,
} from "./tasks";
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
  turnMessage,
  unsent,
} from "./threads";

/** A user's update handed to the agent, before a session's presence says how it stands. */
export type WorkflowEvidence = DistributiveOmit<
  ServedWorkflow,
  "state" | "reason" | "taken_in" | "thread"
> & {
  readonly pickup: "opened" | "queued" | null;
  readonly handed_back: boolean;
  readonly start: ServedStart | null;
};

interface Handover {
  readonly records: RecordCollection<UpdateTaskRecord>;
  readonly workflows: ReadonlyArray<WorkflowEvidence>;
  readonly newest: ReadonlyMap<string, number>;
}

const sameSubject = (a: TaskSubject, b: TaskSubject): boolean => {
  if (a.kind !== b.kind) return false;
  if (a.kind === "page") return true;
  return a.id === (b as { readonly id: string }).id;
};

interface AttentionReading {
  readonly requests: ReadonlyArray<string>;
  readonly questions: ReadonlyArray<string>;
  readonly answers: ReadonlyArray<string>;
  readonly work: ReadonlyArray<{
    readonly id: string;
    readonly inputs: ReadonlyArray<string>;
  }>;
}

const usersActions = (
  work: WorkReading,
): ReadonlyArray<readonly [EventMap["action"], VerbSpec]> => {
  const { page, thread } = work;
  const projections =
    page !== null ? [page.projection, thread.projection] : [thread.projection];
  const actions: Array<readonly [EventMap["action"], VerbSpec]> = [];
  for (const projection of projections) {
    for (const { event: source, spec } of projection.actions.values()) {
      if (source.kind === "action" && source.author === "user" && !unsent(source)) {
        actions.push([source, spec]);
      }
    }
  }
  return actions;
};

export const requests = (work: WorkReading): ReadonlyArray<EventMap["action"]> =>
  usersActions(work)
    .filter(([, spec]) => spec.attention === true)
    .map(([source]) => source);

export const attentionReading = (work: WorkReading): AttentionReading => {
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

  const inputs = usersActions(work);

  return {
    requests: requests(work).map(({ id }) => id),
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
          const threadId = thread.threadByWidget.get(source.widget);
          return (
            sameSubject(subject, { kind: "widget", id: source.widget }) ||
            (threadId !== undefined &&
              sameSubject(subject, { kind: "thread", id: threadId }))
          );
        })
        .map(([source]) => source.id),
    })),
  };
};

export const agentInputs = (work: WorkReading): Set<string> => {
  const records = new Map<string, UpdateTaskRecord>();
  for (const record of work.updates.all) records.set(record.id, record);
  const out = new Set<string>();
  for (const item of work.workflows) {
    if (item.task === null || records.get(item.task)?.next_actor !== "user") {
      out.add(item.input);
    }
  }
  return out;
};

/**
 * For page actions: the latest seq that changed each coordinate, an action or the undo of
 * one; the latest seq at which an undo there withdrew an action the agent knew of, and so
 * may have acted on; and the latest `done` that settled an action on each widget.
 */
const pageActionClocks = (
  events: ReadonlyArray<EventRecord>,
  byId: ReadonlyMap<string, EventRecord>,
): {
  readonly coordSeq: ReadonlyMap<string, number>;
  readonly reopenedSeq: ReadonlyMap<string, number>;
  readonly settledWidgetSeq: ReadonlyMap<string, number>;
} => {
  const coordSeq = new Map<string, number>();
  const reopenedSeq = new Map<string, number>();
  const settledWidgetSeq = new Map<string, number>();
  // A delivery queued before an undo may be read after it, so the whole log says which.
  const known = new Set(
    events.flatMap((event) =>
      event.kind === "pickup" && event.phase === "opened"
        ? event.events
        : event.kind === "start" || event.kind === "task_status"
          ? [event.item]
          : [],
    ),
  );

  for (const event of events) {
    if (event.kind === "task_status" && event.state === "done") {
      const action = byId.get(event.item);
      if (action?.kind === "action" && action.meaning.scope === "page") {
        settledWidgetSeq.set(action.widget, event.seq);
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
  return { coordSeq, reopenedSeq, settledWidgetSeq };
};

/**
 * Whether a press the agent owes on a page widget was made since its widget's latest
 * `done`, or brought back since from one the agent knew of.
 */
const pageActionUnsettled = (
  source: EventMap["action"],
  reopenedSeq: ReadonlyMap<string, number>,
  settledWidgetSeq: ReadonlyMap<string, number>,
): boolean =>
  Math.max(source.seq, reopenedSeq.get(coordinateKey(eventCoordinate(source))) ?? 0) >
  (settledWidgetSeq.get(source.widget) ?? 0);

export const pageActionBatches = (work: WorkReading): Map<string, string> => {
  const pageRecords = new Map<string, string>();
  for (const record of work.updates.all) {
    if (record.thread === null) pageRecords.set(record.id, record.source.id);
  }
  const batches = new Map<string, string>();
  for (const wf of work.workflows) {
    if (wf.task !== null) {
      const head = pageRecords.get(wf.task);
      if (head !== undefined) batches.set(wf.id, head);
    }
  }
  return batches;
};

const handedOver = (params: {
  readonly threads: ReadonlyMap<string, FoldedThread>;
  readonly threadReading: ThreadMarkupReading | null;
  readonly page: PageReading | null;
  readonly events: ReadonlyArray<EventRecord>;
  readonly taskReading: TaskReading;
  readonly questions: RecordCollection<QuestionRecord>;
}): Handover => {
  const { threads, threadReading, page, events, taskReading, questions } = params;
  const deliveries = new Map<string, Map<string, EventMap["pickup"]>>();
  const first = new Map<string, EventMap["pickup"]>();

  for (const event of events) {
    if (event.kind !== "pickup") continue;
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
  const writers = verbWriters();

  const subjectOf = (
    source: EventRecord,
    thread: string | null,
  ):
    | { readonly kind: "widget"; readonly id: string }
    | { readonly kind: "thread"; readonly id: string } =>
    Object.hasOwn(writers, source.kind) &&
    (source.kind === "action" || source.kind === "report")
      ? { kind: "widget", id: source.widget }
      : { kind: "thread", id: thread ?? "" };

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
    });
    records.set(source.id, record);
    return record.id;
  };

  const buildWorkflow = (
    source: EventRecord,
    thread: string | null = null,
    task: string | null = null,
    failure: EventRecord | null = null,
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
      start !== null
        ? { detail: start.text, detail_seq: start.seq }
        : { detail: null, detail_seq: null };
    const common = {
      ...line,
      id: source.id,
      input: source.id,
      message: target.kind === "thread" ? turnMessage(source) : null,
      seq: source.seq,
      coordinate:
        target.kind === "widget" &&
        (source.kind === "action" || source.kind === "report")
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
      failure:
        failure !== null ? { id: failure.id, attempt: failure.attempt ?? null } : null,
      handed_back: failure !== null,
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

  const widgetQuestions = new Map<string, QuestionRecord>();
  for (const item of questions.all) {
    if (item.source.kind === "widget") widgetQuestions.set(item.source.id, item);
  }

  const actions = new Map<string, readonly [EventMap["action"], VerbSpec, boolean]>();
  for (const doc of [page, threadReading]) {
    if (doc === null) continue;
    const isPage = doc === page;
    for (const [coordKey, { event: source, spec }] of doc.projection.actions) {
      if (source.kind !== "action" || source.author !== "user" || unsent(source)) {
        continue;
      }
      const parts = coordKey.split("\0");
      const key = `${parts[0]}\0${parts[1]}`;
      const prev = actions.get(key);
      if (prev === undefined || source.seq > prev[0].seq) {
        actions.set(key, [source, spec, isPage]);
      }
    }
  }

  const stamped = new Set<string>();
  let latestRev = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.kind === "version") {
      latestRev = Math.max(latestRev, event.revision);
    } else if (event.kind === "action" && latestRev > event.revision) {
      stamped.add(event.id);
    }
  }

  const { coordSeq, reopenedSeq, settledWidgetSeq } = pageActionClocks(events, byId);
  const owedPage = new Map<string, Array<EventMap["action"]>>();
  const inThread = new Map<
    string | undefined,
    Array<readonly [EventMap["action"], boolean]>
  >();

  for (const [source, spec, onPage] of actions.values()) {
    const item = widgetQuestions.get(source.widget);
    if (item !== undefined && isOpen(item)) continue;
    const owed = item !== undefined && answered(item);
    if (!onPage) {
      const threadId = threadReading?.threadByWidget.get(source.widget);
      getOrInsert(inThread, threadId, () => []).push([source, owed]);
      continue;
    }
    const byIdPage = page!.document.byId;
    if (!byIdPage.has(source.meaning.unit) && !owed && spec["record"]) continue;
    if (owed) {
      if (pageActionUnsettled(source, reopenedSeq, settledWidgetSeq)) {
        getOrInsert(owedPage, source.widget, () => []).push(source);
      }
    } else if (byIdPage.has(source.widget) && !stamped.has(source.id)) {
      workflows.push(buildWorkflow(source));
    }
  }

  for (const waiting of owedPage.values()) {
    waiting.sort((a, b) => a.seq - b.seq);
    const address = waiting[waiting.length - 1]!;
    let gaveUp: EventRecord | null = deliveries.get(address.id)?.get("failed") ?? null;
    if (
      gaveUp !== null &&
      gaveUp.seq < (coordSeq.get(coordinateKey(eventCoordinate(address))) ?? 0)
    ) {
      gaveUp = null;
    }
    addBatch(waiting, null, gaveUp);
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
    let lastMessage = 0;
    for (const turn of agents) {
      if (
        (turn.kind === "comment" || turn.kind === "reply") &&
        !turn.failure &&
        turn.seq > lastMessage
      ) {
        lastMessage = turn.seq;
      }
    }
    for (const [source, owed] of inThread.get(threadId) ?? []) {
      if (owed) {
        inputs.set(source.id, source);
      } else if (source.seq > closed && source.seq >= lastMessage) {
        workflows.push(buildWorkflow(source, threadId));
      }
    }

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
      if (response.failure && superseded <= response.seq && inputs.has(respondsId)) {
        const failedTurns: Array<EventRecord> = [];
        for (const t of each.turns) {
          const inp = inputs.get(t.id);
          if (inp !== undefined) failedTurns.push(inp);
        }
        addBatch(failedTurns, threadId, response);
      }
    }

    const answering = thread.answered_by;
    const waiting: Array<EventRecord> = [];
    for (const t of walked.waiting) {
      const inp = inputs.get(t.id);
      if (
        inp !== undefined &&
        (answering === null || (t.kind === "action" && t.seq > answering.seq))
      ) {
        waiting.push(inp);
      }
    }
    if (waiting.length > 0) addBatch(waiting, threadId);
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

  return { records: collection(sortedRecords), workflows, newest };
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
  private _handover: Handover | undefined;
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

  private get handover(): Handover {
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
    return this.handover.workflows;
  }

  get updates(): RecordCollection<UpdateTaskRecord> {
    return this.handover.records;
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
  readonly last: EventRecord | undefined;
  readonly reading: WorkReading;
}
const keptWork = new WeakMap<SourceReading, KeptWork>();

/**
 * Pure `WorkReading` factory for one log beside a revision,
 * taking a defensive copy of `events`. The latest reading of each source is kept, so
 * what a caller works out before it takes the page's log stands once it holds it,
 * unless the log moved (`Presence.readAhead`).
 */
export const pageWork = (
  events: ReadonlyArray<EventRecord>,
  source: SourceReading,
  revision: number,
): WorkReading => {
  const { length } = events;
  const last = events[length - 1];
  const kept = keptWork.get(source);
  if (kept?.revision === revision && kept.length === length && kept.last === last) {
    return kept.reading;
  }
  const snapshot = [...events];
  const reading = new WorkReading(snapshot, source.registry, () =>
    pageReading(source, snapshot, revision),
  );
  keptWork.set(source, { revision, length, last, reading });
  return reading;
};
