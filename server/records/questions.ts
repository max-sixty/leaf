/**
 * Page and thread question folds, task gating, discussion attribution, and
 * `readDocument` (`src/leaf/log/questions.py`,
 * `src/leaf/records/document_reading.py`).
 *
 * Pure TypeScript functions with zero I/O or global caches.
 */
import { Predicate } from "effect";
import type { LfElementRecord, SourceDocument } from "../source/html";
import { type Spoken, enclosingOf } from "../source/passages";
import { type QuestionSources, asks, questionSources } from "../source/reading";
import type { RegistryObject, VerbSpec } from "../source/registry";
import type { EventRecord } from "./events";
import { ownWords } from "./facts";
import {
  AuthoredOrders,
  type PageReading,
  type StateProjection,
  type ThreadMarkupReading,
  attributeMarks,
  onceAsked,
  questionValue,
  retirementOutcomes,
} from "./projection";
import {
  type WorkRecord,
  answered,
  ended,
  eventReference,
  isOpen,
  on,
} from "./standing";
import {
  type FoldedThread,
  coordinateKey,
  unansweredAgentTurn,
  updatesToAnswer,
} from "./threads";

export interface QuestionRecord extends WorkRecord {
  readonly source:
    | { readonly kind: "widget"; readonly id: string; readonly tag: string }
    | { readonly kind: "message"; readonly id: string };
}

interface MutableQuestionRecord {
  id: string;
  source:
    | { readonly kind: "widget"; readonly id: string; readonly tag: string }
    | { readonly kind: "message"; readonly id: string };
  thread: string | null;
  message: string | null;
  prompt: { readonly text: string | null; readonly target: string | null };
  answer: Readonly<Record<string, unknown>> | null;
  end: Readonly<Record<string, unknown>> | null;
  next_actor: "user" | "agent" | null;
  state: "waiting" | "running" | "stalled" | "later" | "on_hold" | "ended";
  reason: string | null;
  outcome: "done" | "failed" | "dropped" | null;
  [key: string]: unknown;
}

const questionIds = (
  message: Readonly<Record<string, unknown>>,
): ReadonlyArray<string> => {
  const asked = message["question"];
  if (asked === true) return [`message:${String(message["id"])}`];
  return Array.isArray(asked) ? (asked as ReadonlyArray<string>) : [];
};

export const questionsInWords = (
  events: ReadonlyArray<EventRecord>,
  names: Readonly<Record<string, string>>,
  thread: string,
): Set<string> => {
  const out = new Set<string>();
  for (const event of events) {
    if (event["question"] && names[String(event["id"])] === thread) {
      for (const q of questionIds(event)) out.add(q);
    }
  }
  return out;
};

const settleByWords = (
  record: MutableQuestionRecord,
  answer: EventRecord | null,
): void => {
  if (answer === null) return;
  Object.assign(record, ended("done"));
  const value: Record<string, unknown> = {};
  if (Object.hasOwn(answer, "text")) value["text"] = answer["text"];
  if (Object.hasOwn(answer, "emoji")) value["emoji"] = answer["emoji"];
  record.answer = {
    value,
    event: eventReference(answer),
  };
};

export const actionAnswers = (
  events: ReadonlyArray<EventRecord>,
  projection: StateProjection,
  within: Readonly<Record<string, ReadonlyArray<string>>>,
  revision: number | null,
): Record<string, boolean> => {
  const widgetOf = new Map<string, string>();
  const said: Record<string, boolean> = {};
  const askedAgain = new Map<string, { floor: number; since: Set<string> }>();

  for (const event of events) {
    const kind = String(event["kind"]);
    const hasRestated = Array.isArray(event["restated"]);
    if ((kind === "action" || hasRestated) && revision !== null) {
      if (Number(event["revision"]) > revision) continue;
    }
    if (kind === "action") {
      const id = String(event["id"]);
      if (!projection.classified.has(id)) continue;
      const widget = String(event["widget"]);
      widgetOf.set(id, widget);
      const entry = askedAgain.get(widget);
      const floor = entry?.floor ?? 0;
      const current = floor <= Number(event["revision"]);
      if (current && entry !== undefined) {
        entry.since.add(id);
      }
      if (Object.hasOwn(event, "answered") && Object.hasOwn(projection.inForce, id)) {
        said[widget] = Boolean(event["answered"]) && current;
      }
    } else if (kind === "undo") {
      const undoes = String(event["undoes"]);
      const widget = widgetOf.get(undoes);
      if (widget === undefined) continue;
      const entry = askedAgain.get(widget);
      entry?.since.delete(undoes);
      if (Object.hasOwn(event, "answered")) {
        said[widget] =
          Boolean(event["answered"]) && (entry === undefined || entry.since.size > 0);
      }
    } else if (hasRestated) {
      const rev = Number(event["revision"]);
      for (const identity of event["restated"] as ReadonlyArray<string>) {
        const chain = within[identity] ?? [identity];
        for (const element of chain) {
          said[element] = false;
          askedAgain.set(element, { floor: rev, since: new Set() });
        }
      }
    }
  }
  return said;
};

const anchorsWithAgent = (
  threads: Readonly<Record<string, FoldedThread>>,
): Array<Readonly<Record<string, unknown>>> => {
  const out: Array<Readonly<Record<string, unknown>>> = [];
  for (const thread of Object.values(threads)) {
    if (
      updatesToAnswer(thread).length > 0 &&
      thread.anchor !== null &&
      Predicate.isString(thread.anchor["element"]) &&
      thread.anchor["element"].length > 0
    ) {
      out.push(thread.anchor);
    }
  }
  return out;
};

const NARROW_ANCHOR_KEYS = ["quote", "datum", "part", "name"] as const;

const discussedBy = <T extends WorkRecord>(
  records: ReadonlyArray<T>,
  within: Readonly<Record<string, ReadonlyArray<string>>>,
): ((anchor: Readonly<Record<string, unknown>>) => Array<T>) => {
  const items = new Map<string, Array<T>>();
  const grouped = new Map<string, Array<T>>();
  const enclosed = new Map<string, Array<T>>();

  for (const record of records) {
    const sourceId = record.source.id;
    let itemList = items.get(sourceId);
    if (itemList === undefined) {
      itemList = [];
      items.set(sourceId, itemList);
    }
    itemList.push(record);

    const target = record.prompt.target;
    if (target !== null) {
      let groupList = grouped.get(target);
      if (groupList === undefined) {
        groupList = [];
        grouped.set(target, groupList);
      }
      groupList.push(record);
    }

    for (const around of new Set(within[sourceId] ?? [])) {
      let encList = enclosed.get(around);
      if (encList === undefined) {
        encList = [];
        enclosed.set(around, encList);
      }
      encList.push(record);
    }
  }

  return (anchor) => {
    const element = String(anchor["element"]);
    const chain = within[element] ?? [];
    let matched: Array<T> | undefined;
    for (let i = chain.length - 1; i >= 0; i--) {
      const hit = items.get(chain[i]!);
      if (hit !== undefined) {
        matched = hit;
        break;
      }
    }
    if (
      matched === undefined &&
      !NARROW_ANCHOR_KEYS.some((key) => Object.hasOwn(anchor, key))
    ) {
      matched = enclosed.get(element);
    }
    if (matched === undefined) {
      for (let i = chain.length - 1; i >= 0; i--) {
        const hit = grouped.get(chain[i]!);
        if (hit !== undefined) {
          matched = hit;
          break;
        }
      }
    }
    return matched !== undefined ? [...matched] : [];
  };
};

export const threadTopics = <T extends WorkRecord>(
  threads: Readonly<Record<string, FoldedThread>>,
  records: ReadonlyArray<T>,
  within: Readonly<Record<string, ReadonlyArray<string>>>,
): Record<string, Array<T>> => {
  const about = discussedBy(records, within);
  const out: Record<string, Array<T>> = {};
  for (const [identity, thread] of Object.entries(threads)) {
    out[identity] =
      thread.anchor !== null && Object.hasOwn(thread.anchor, "element")
        ? about(thread.anchor)
        : [];
  }
  return out;
};

export const answeredInWords = (record: WorkRecord): boolean =>
  record.source.kind === "message";

const markDiscussed = (
  records: ReadonlyArray<MutableQuestionRecord>,
  anchors: ReadonlyArray<Readonly<Record<string, unknown>>>,
  within: Readonly<Record<string, ReadonlyArray<string>>>,
): void => {
  const about = discussedBy(records, within);
  for (const anchor of anchors) {
    for (const record of about(anchor)) {
      if (record.next_actor === "user") {
        (record as MutableQuestionRecord).next_actor = "agent";
      }
    }
  }
};

export const applyTaskGates = (
  records: ReadonlyArray<MutableQuestionRecord>,
  openOwnTasks: ReadonlyArray<
    Readonly<{ readonly gates?: ReadonlyArray<string> | undefined }>
  >,
): void => {
  const gated = new Set<string>();
  for (const task of openOwnTasks) {
    for (const target of task.gates ?? []) gated.add(target);
  }
  if (gated.size === 0) return;
  for (const record of records) {
    if (
      record.source.kind === "widget" &&
      gated.has(record.id) &&
      record.next_actor === "user"
    ) {
      record.next_actor = "agent";
    }
  }
};

const reduceQuestions = (params: {
  readonly sources: QuestionSources;
  readonly projection: StateProjection;
  readonly byId: Readonly<Record<string, LfElementRecord>>;
  readonly spoken: Readonly<Record<string, Spoken>>;
  readonly registry: RegistryObject;
  readonly dropped: ReadonlySet<string>;
  readonly settledAway: ReadonlySet<string>;
  readonly revision: number | null;
  readonly events: ReadonlyArray<EventRecord>;
}): Array<MutableQuestionRecord> => {
  const {
    sources,
    projection,
    byId,
    spoken,
    registry,
    dropped,
    settledAway,
    revision,
    events,
  } = params;

  const marks = attributeMarks(byId, spoken, registry);
  const orders = new AuthoredOrders(byId, registry);
  const answers = actionAnswers(events, projection, enclosingOf(spoken), revision);
  const asked = onceAsked(events, revision);

  const records: Array<MutableQuestionRecord> = [];
  for (const [record, shown] of sources.asking) {
    const unit = record.attrs.id;
    if (unit === undefined || unit.length === 0) continue;
    const exists = !(dropped.has(unit) || shown);
    const localAsks = asks(record, registry);
    const local = exists && localAsks;
    const isAnswered = answers[unit] ?? false;

    const owned = projection.actionsByOwner.get(unit);
    if (!exists && !(settledAway.has(unit) && isAnswered)) continue;

    let hasAnswerMeaning = false;
    if (owned !== undefined) {
      for (const held of owned.values()) {
        const m = held.event["meaning"];
        if (Predicate.isObject(m) && Object.hasOwn(m, "answer")) {
          hasAnswerMeaning = true;
          break;
        }
      }
    }
    const registered = localAsks || asked.has(unit) || hasAnswerMeaning;
    if (!registered) continue;

    const entry = registry[record.tag] as RegistryObject;
    const stands = isAnswered ? ended("done") : local ? on("user") : ended("dropped");
    const awaits = entry["awaits"] as Readonly<Record<string, unknown>>;
    const valueVerb = String(awaits["value"]);
    const verbs = entry["verbs"] as Record<string, VerbSpec>;
    const [value, hasContent] = questionValue(
      unit,
      valueVerb,
      verbs[valueVerb]!,
      byId,
      marks,
      orders,
      projection,
      isAnswered,
    );

    let latestValueSeq = 0;
    if (owned !== undefined) {
      for (const held of owned.values()) {
        if (held.coordinate[2] === valueVerb && held.event.seq > latestValueSeq) {
          latestValueSeq = held.event.seq;
        }
      }
    }
    let provenance: EventRecord | null = null;
    if (owned !== undefined) {
      for (const held of owned.values()) {
        const m = held.event["meaning"];
        if (
          held.event.seq >= latestValueSeq &&
          Predicate.isObject(m) &&
          Object.hasOwn(m, "answer") &&
          (provenance === null || held.event.seq > provenance.seq)
        ) {
          provenance = held.event;
        }
      }
    }
    const heldValue = owned?.get(coordinateKey([unit, unit, valueVerb]));
    const words = heldValue !== undefined ? ownWords(heldValue.event) : [];
    const prompt = sources.prompts[unit]!;

    records.push({
      id: `widget:${unit}`,
      source: { kind: "widget", id: unit, tag: record.tag },
      thread: null,
      message: null,
      prompt: { text: prompt.text, target: prompt.target },
      answer: hasContent
        ? {
            value,
            event: eventReference(provenance),
            ...(words.length > 0 ? { words } : {}),
          }
        : null,
      end: null,
      ...stands,
    });
  }
  return records;
};

const pageQuestionReadings = (params: {
  readonly sources: QuestionSources;
  readonly projection: StateProjection;
  readonly byId: Readonly<Record<string, LfElementRecord>>;
  readonly spoken: Readonly<Record<string, Spoken>>;
  readonly registry: RegistryObject;
  readonly dropped: ReadonlySet<string>;
  readonly threads: Readonly<Record<string, FoldedThread>>;
  readonly within: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly settledAway?: ReadonlySet<string>;
  readonly revision?: number | null;
  readonly events?: ReadonlyArray<EventRecord>;
}): Array<QuestionRecord> => {
  const records = reduceQuestions({
    sources: params.sources,
    projection: params.projection,
    byId: params.byId,
    spoken: params.spoken,
    registry: params.registry,
    dropped: params.dropped,
    settledAway: params.settledAway ?? new Set(),
    revision: params.revision ?? null,
    events: params.events ?? [],
  });
  markDiscussed(records, anchorsWithAgent(params.threads), params.within);
  return records;
};

class ThreadAnswers {
  readonly messages: ReadonlyArray<EventRecord>;
  readonly position: ReadonlyMap<string, number>;
  readonly said: ReadonlyArray<number>;
  readonly owed: EventRecord | null;

  constructor(thread: FoldedThread) {
    this.messages = thread.msgs;
    const position = new Map<string, number>();
    const said: Array<number> = [];
    for (let i = 0; i < this.messages.length; i++) {
      const m = this.messages[i]!;
      position.set(String(m["id"]), i);
      if (
        m["author"] === "user" &&
        Boolean(m["text"] || m["emoji"]) &&
        !m["ephemeral"]
      ) {
        said.push(i);
      }
    }
    this.position = position;
    this.said = said;
    this.owed = unansweredAgentTurn(thread);
  }

  seq(messageId: string): number {
    return this.messages[this.position.get(messageId)!]!.seq;
  }

  firstAnswer(messageId: string): EventRecord | null {
    const pos = this.position.get(messageId)!;
    // bisect_right in `this.said`
    let lo = 0;
    let hi = this.said.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.said[mid]! <= pos) lo = mid + 1;
      else hi = mid;
    }
    return lo < this.said.length ? this.messages[this.said[lo]!]! : null;
  }
}

export const threadQuestionReadings = (
  events: ReadonlyArray<EventRecord>,
  registry: RegistryObject,
  threads: Readonly<Record<string, FoldedThread>>,
  reading: ThreadMarkupReading,
): Array<QuestionRecord> => {
  const records = reduceQuestions({
    sources: questionSources(reading.structure, registry),
    projection: reading.projection,
    byId: reading.byId,
    spoken: reading.spoken,
    registry,
    dropped: new Set(),
    settledAway: new Set(),
    revision: null,
    events,
  });

  for (const record of records) {
    const source = record.source.id;
    record.thread = reading.threadByWidget[source] ?? null;
    record.message = reading.structure.messageByWidget[source] ?? null;
  }

  const first = new Map<string, string>();
  const newest = new Map<string, readonly [string, EventRecord]>();
  for (const [identity, thread] of Object.entries(threads)) {
    for (const message of thread.msgs) {
      if (message["question"]) {
        for (const question of questionIds(message)) {
          if (!first.has(question)) {
            first.set(question, String(message["text"] ?? ""));
          }
          newest.set(question, [identity, message]);
        }
      }
    }
  }

  for (const [question, [identity, message]] of newest) {
    records.push({
      id: question,
      source: {
        kind: "message",
        id: question.startsWith("message:") ? question.slice(8) : question,
      },
      thread: identity,
      message: String(message["id"]),
      prompt: { text: first.get(question) ?? "", target: null },
      answer: null,
      end: null,
      ...on("user"),
    });
  }

  const readings = new Map<string, ThreadAnswers>();
  for (const record of records) {
    const tid = record.thread!;
    const thread = threads[tid]!;
    let answers = readings.get(tid);
    if (answers === undefined) {
      answers = new ThreadAnswers(thread);
      readings.set(tid, answers);
    }
    const inWords = answeredInWords(record);
    const asked = answers.seq(record.message!);
    let closed: number | null = null;
    for (const closing of thread.closings) {
      const place = Predicate.isNumber(closing.seq) ? closing.seq : Infinity;
      if (place > asked && (closed === null || place < closed)) {
        closed = place;
      }
    }
    if (isOpen(record) && inWords) {
      const answer = answers.firstAnswer(record.message!);
      if (closed === null || (answer !== null && answer.seq < closed)) {
        settleByWords(record, answer);
      }
    }
    if (record.next_actor === null) continue;
    const turn = answers.owed;
    if (closed !== null) {
      record.next_actor = null;
    } else if (!inWords && turn !== null && turn.seq > asked) {
      record.next_actor = "agent";
    }
  }
  return records;
};

export const settledByMessage = (
  records: ReadonlyArray<WorkRecord>,
): Record<string, Array<{ readonly id: string; readonly text: string | null }>> => {
  const settled: Record<
    string,
    Array<{ readonly id: string; readonly text: string | null }>
  > = {};
  for (const record of records) {
    if (answeredInWords(record) && answered(record)) {
      const ev = record.answer?.["event"] as Readonly<Record<string, unknown>>;
      const msgId = String(ev["id"]);
      (settled[msgId] ??= []).push({ id: record.id, text: record.prompt.text });
    }
  }
  return settled;
};

export const waitingInThread = (
  records: ReadonlyArray<WorkRecord>,
  threads: Readonly<Record<string, FoldedThread>>,
): ((
  thread: string,
  before: number,
) => Array<{ readonly id: string; readonly text: string }>) => {
  const asked = new Map<
    string,
    Array<readonly [number, { readonly id: string; readonly text: string }]>
  >();
  const messagesByThread = new Map<string, Map<string, EventRecord>>();

  for (const record of records) {
    if (record.source.kind !== "widget" || !isOpen(record)) continue;
    if (record.thread === null || record.next_actor === null) continue;
    let msgMap = messagesByThread.get(record.thread);
    if (msgMap === undefined) {
      msgMap = new Map();
      for (const m of threads[record.thread]!.msgs) {
        msgMap.set(String(m["id"]), m);
      }
      messagesByThread.set(record.thread, msgMap);
    }
    const message = msgMap.get(record.message!)!;
    let list = asked.get(record.thread);
    if (list === undefined) {
      list = [];
      asked.set(record.thread, list);
    }
    list.push([
      message.seq,
      {
        id: record.id,
        text: record.prompt.text || String(message["text"] ?? ""),
      },
    ]);
  }

  return (thread, before) =>
    (asked.get(thread) ?? []).filter(([seq]) => seq < before).map(([, q]) => q);
};

// --- `DocumentReading` (`src/leaf/records/document_reading.py`) ---

export interface DocumentReading {
  readonly document: SourceDocument;
  readonly projection: StateProjection;
  readonly questions: ReadonlyArray<QuestionRecord>;
  readonly within: Readonly<Record<string, ReadonlyArray<string>>>;
}

export const readDocument = (
  page: PageReading,
  threads: Readonly<Record<string, FoldedThread>>,
): DocumentReading => {
  const passages = page.reading.decidedPassages(
    retirementOutcomes(page.projection.actions),
  );
  const dropped = new Set<string>([
    ...Object.keys(passages.retired),
    ...Object.keys(passages.gone),
  ]);
  const questions = pageQuestionReadings({
    sources: page.reading.questionSources,
    projection: page.projection,
    byId: page.document.byId,
    spoken: page.spoken,
    registry: page.registry,
    dropped,
    threads,
    within: page.within,
    settledAway: new Set(Object.keys(passages.gone)),
    revision: page.revision,
    events: page.events,
  });
  return {
    document: page.document,
    projection: page.projection,
    questions,
    within: page.within,
  };
};
