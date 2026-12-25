/**
 * Page and thread question folds, task gating, discussion attribution, and
 * `readDocument` (`src/leaf/log/questions.py`,
 * `src/leaf/records/document_reading.py`).
 *
 * Pure TypeScript functions with zero I/O or global caches.
 */
import { Predicate } from "effect";
import type {
  ServedAnswer,
  ServedMessageQuestionSource,
  ServedQuestion,
  ServedWidgetQuestionSource,
} from "../../browser/types/contract";
import type { LfElementRecord, SourceDocument } from "../source/html";
import { type Spoken, collapse, enclosingOf, pagePassages } from "../source/passages";
import { type QuestionSources, asks, questionSources } from "../source/reading";
import { type ComposedRegistry, elementDeclaration } from "../source/registry";
import {
  type EventRecord,
  type FoldedMessage,
  type ServedAnchor,
  getOrInsert,
} from "./events";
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
import { type WorkRecord, ended, eventReference, isOpen, on } from "./standing";
import {
  type FoldedThread,
  coordinateKey,
  unansweredAgentTurn,
  updatesToAnswer,
} from "./threads";

export type QuestionRecord =
  | (Omit<Extract<ServedQuestion, { readonly thread: null }>, "answered"> & {
      readonly source: ServedWidgetQuestionSource;
    })
  | (Omit<
      Extract<
        ServedQuestion,
        { readonly source: ServedWidgetQuestionSource; readonly thread: string }
      >,
      "answered"
    > & {
      readonly source: ServedWidgetQuestionSource;
    })
  | (Omit<
      Extract<ServedQuestion, { readonly source: ServedMessageQuestionSource }>,
      "answered"
    > & {
      readonly source: ServedMessageQuestionSource;
    });

type MutableQuestionBase = {
  id: string;
  source: ServedWidgetQuestionSource | ServedMessageQuestionSource;
  thread: string | null;
  message: string | null;
  prompt: { readonly text: string | null; readonly target: string | null };
  answer: ServedAnswer | null;
  end: null;
  next_actor: WorkRecord["next_actor"];
  state: WorkRecord["state"];
  reason: WorkRecord["reason"];
  outcome: WorkRecord["outcome"];
};

type MutableQuestionRecord = MutableQuestionBase;

const toQuestionRecord = (r: MutableQuestionRecord): QuestionRecord => {
  if (r.source.kind === "message") {
    return {
      ...r,
      source: r.source,
      thread: r.thread!,
      message: r.message!,
      answer: r.answer as Extract<
        ServedQuestion,
        { readonly source: ServedMessageQuestionSource }
      >["answer"],
    };
  }
  if (r.thread !== null && r.message !== null) {
    return {
      ...r,
      source: r.source,
      thread: r.thread,
      message: r.message,
    };
  }
  return {
    ...r,
    source: r.source,
    thread: null,
    message: null,
  };
};

export const questionIds = (message: EventRecord): ReadonlyArray<string> => {
  const asked = message.question;
  if (asked === true) return [`message:${message.id}`];
  return Array.isArray(asked) ? asked : [];
};

export const questionsInWords = (
  events: ReadonlyArray<EventRecord>,
  names: ReadonlyMap<string, string>,
  thread: string,
): Set<string> => {
  const out = new Set<string>();
  for (const event of events) {
    if (event.question !== undefined && names.get(event.id) === thread) {
      for (const q of questionIds(event)) out.add(q);
    }
  }
  return out;
};

const settleByWords = (
  record: MutableQuestionRecord,
  answer: FoldedMessage | null,
): void => {
  if (answer === null) return;
  Object.assign(record, ended("done"));
  const value: Record<string, unknown> = {};
  if (Object.hasOwn(answer, "text")) value["text"] = answer.text;
  if (Object.hasOwn(answer, "emoji")) value["emoji"] = answer.emoji;
  record.answer = { value, event: eventReference(answer) };
};

export const actionAnswers = (
  events: ReadonlyArray<EventRecord>,
  projection: StateProjection,
  within: ReadonlyMap<string, ReadonlyArray<string>>,
  revision: number | null,
): Map<string, boolean> => {
  const widgetOf = new Map<string, string>();
  const said = new Map<string, boolean>();
  // Widget -> its actions, oldest first, that an undo can take back to the word before.
  const made = new Map<string, Array<string>>();
  const askedAgain = new Map<string, { floor: number; since: Set<string> }>();

  for (const event of events) {
    const hasRestated = event.restated !== undefined;
    if ((event.kind === "action" || hasRestated) && revision !== null) {
      if ((event.revision ?? 0) > revision) continue;
    }
    if (event.kind === "action") {
      if (!projection.classified.has(event.id)) continue;
      widgetOf.set(event.id, event.widget);
      getOrInsert(made, event.widget, () => []).push(event.id);
      const entry = askedAgain.get(event.widget);
      const floor = entry?.floor ?? 0;
      const current = floor <= event.revision;
      if (current && entry !== undefined) entry.since.add(event.id);
      if (Object.hasOwn(event, "answered") && projection.inForce.has(event.id)) {
        said.set(event.widget, Boolean(event.answered) && current);
      }
    } else if (event.kind === "undo") {
      const widget = widgetOf.get(event.undoes);
      if (widget === undefined) continue;
      widgetOf.delete(event.undoes);
      const entry = askedAgain.get(widget);
      entry?.since.delete(event.undoes);
      const stack = made.get(widget)!;
      if (stack.length > 0 && stack[stack.length - 1] === event.undoes) {
        stack.pop();
        continue;
      }
      stack.length = 0;
      if (Object.hasOwn(event, "answered")) {
        said.set(
          widget,
          Boolean(event.answered) && (entry === undefined || entry.since.size > 0),
        );
      }
    } else if (hasRestated && event.revision !== undefined) {
      for (const identity of event.restated!) {
        for (const element of within.get(identity) ?? [identity]) {
          said.set(element, false);
          askedAgain.set(element, { floor: event.revision, since: new Set() });
        }
      }
    }
  }
  return said;
};

type LiveAnchor = NonNullable<ServedAnchor>;

const anchorsWithAgent = (
  threads: ReadonlyMap<string, FoldedThread>,
): Array<LiveAnchor> => {
  const out: Array<LiveAnchor> = [];
  for (const thread of threads.values()) {
    if (
      updatesToAnswer(thread).length > 0 &&
      thread.anchor !== null &&
      Predicate.isString(thread.anchor.element) &&
      thread.anchor.element.length > 0
    ) {
      out.push(thread.anchor);
    }
  }
  return out;
};

const NARROW_ANCHOR_KEYS = ["quote", "datum", "part", "name"] as const;

/** The questions among `records` that a thread at a given anchor is about. */
export const discussedBy = <T extends WorkRecord>(
  records: ReadonlyArray<T>,
  within: ReadonlyMap<string, ReadonlyArray<string>>,
): ((anchor: LiveAnchor) => Array<T>) => {
  const items = new Map<string, Array<T>>();
  const grouped = new Map<string, Array<T>>();
  const enclosed = new Map<string, Array<T>>();

  for (const record of records) {
    const sourceId = record.source.id;
    getOrInsert(items, sourceId, () => []).push(record);
    if (record.prompt.target !== null) {
      getOrInsert(grouped, record.prompt.target, () => []).push(record);
    }
    for (const around of new Set(within.get(sourceId) ?? [])) {
      getOrInsert(enclosed, around, () => []).push(record);
    }
  }

  return (anchor) => {
    const element = String(anchor.element);
    const chain = within.get(element) ?? [];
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

/**
 * The questions among `records` that a thread at a given anchor keeps with the agent
 * while the agent owes it an answer: those it is about (`discussedBy`), except where the
 * anchor names one item of the asking widget and its others still wait on the user: a
 * `datum` or `part` the widget draws, or an element inside a widget with a verb that
 * answers for one `unit`, as each row of a table has its own answer.
 */
export const heldBy = <T extends WorkRecord>(
  records: ReadonlyArray<T>,
  within: ReadonlyMap<string, ReadonlyArray<string>>,
  registry: ComposedRegistry,
): ((anchor: LiveAnchor) => Array<T>) => {
  const about = discussedBy(records, within);
  const answersEach = ({ source }: T) =>
    source.kind === "widget" &&
    Object.values(elementDeclaration(registry, source.tag ?? "")?.verbs ?? {}).some(
      ({ unit }) => unit !== "widget",
    );
  return (anchor) => {
    const element = String(anchor.element);
    const drawn = Object.hasOwn(anchor, "datum") || Object.hasOwn(anchor, "part");
    return about(anchor).filter((record) =>
      record.source.id === element
        ? !drawn
        : !(within.get(element)?.includes(record.source.id) && answersEach(record)),
    );
  };
};

/**
 * Each thread's id and the questions that `about` (`discussedBy` or `heldBy`) reads from
 * its anchor; a thread with no element has none.
 */
export const threadTopics = <T extends WorkRecord>(
  threads: ReadonlyMap<string, FoldedThread>,
  about: (anchor: LiveAnchor) => Array<T>,
): Map<string, Array<T>> => {
  const out = new Map<string, Array<T>>();
  for (const [identity, thread] of threads) {
    out.set(
      identity,
      thread.anchor !== null && Object.hasOwn(thread.anchor, "element")
        ? about(thread.anchor)
        : [],
    );
  }
  return out;
};

export const answeredInWords = (record: WorkRecord): boolean =>
  record.source.kind === "message";

/** Hand each open question that a thread at one of `anchors` holds to the agent. */
const markDiscussed = (
  records: ReadonlyArray<MutableQuestionRecord>,
  anchors: ReadonlyArray<LiveAnchor>,
  within: ReadonlyMap<string, ReadonlyArray<string>>,
  registry: ComposedRegistry,
): void => {
  const held = heldBy(records, within, registry);
  for (const anchor of anchors) {
    for (const record of held(anchor)) {
      if (record.next_actor === "user") record.next_actor = "agent";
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
  readonly byId: ReadonlyMap<string, LfElementRecord>;
  readonly spoken: ReadonlyMap<string, Spoken>;
  readonly registry: ComposedRegistry;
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
    const isAnswered = answers.get(unit) ?? false;

    if (!exists && !(settledAway.has(unit) && isAnswered)) continue;

    const answering = (projection.actionsByOwner.get(unit) ?? []).filter(({ event }) =>
      Object.hasOwn(event.meaning, "answer"),
    );
    const registered = localAsks || asked.has(unit) || answering.length > 0;
    if (!registered) continue;

    const entry = elementDeclaration(registry, record.tag)!;
    const stands = isAnswered ? ended("done") : local ? on("user") : ended("dropped");
    const valueVerb = entry.awaits!.value;
    const [value, hasContent] = questionValue(
      unit,
      valueVerb,
      entry.verbs![valueVerb]!,
      byId,
      marks,
      orders,
      projection,
      isAnswered,
    );

    const latestValueSeq = Math.max(
      0,
      ...(projection.actionsByOwner.get(unit) ?? [])
        .filter((held) => held.coordinate[2] === valueVerb)
        .map((held) => held.event.seq),
    );
    const provenance =
      answering
        .map((held) => held.event)
        .filter((event) => event.seq >= latestValueSeq)
        .sort((a, b) => b.seq - a.seq)[0] ?? null;
    const heldValue = projection.actions.get(coordinateKey([unit, unit, valueVerb]));
    const words = heldValue !== undefined ? ownWords(heldValue.event) : [];
    const prompt = sources.prompts.get(unit)!;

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
  readonly byId: ReadonlyMap<string, LfElementRecord>;
  readonly spoken: ReadonlyMap<string, Spoken>;
  readonly registry: ComposedRegistry;
  readonly dropped: ReadonlySet<string>;
  readonly threads: ReadonlyMap<string, FoldedThread>;
  readonly within: ReadonlyMap<string, ReadonlyArray<string>>;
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
  markDiscussed(
    records,
    anchorsWithAgent(params.threads),
    params.within,
    params.registry,
  );
  return records.map(toQuestionRecord);
};

class ThreadAnswers {
  readonly messages: ReadonlyArray<FoldedMessage>;
  readonly position: ReadonlyMap<string, number>;
  readonly said: ReadonlyArray<number>;
  readonly owed: EventRecord | null;

  constructor(thread: FoldedThread) {
    this.messages = thread.msgs;
    const position = new Map<string, number>();
    const said: Array<number> = [];
    for (let i = 0; i < this.messages.length; i++) {
      const m = this.messages[i]!;
      position.set(m.id, i);
      if (m.author === "user" && Boolean(m.text || m.emoji) && !m.ephemeral) {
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

  firstAnswer(messageId: string): FoldedMessage | null {
    const pos = this.position.get(messageId)!;
    const at = this.said.find((index) => index > pos);
    return at !== undefined ? this.messages[at]! : null;
  }
}

export const threadQuestionReadings = (
  events: ReadonlyArray<EventRecord>,
  registry: ComposedRegistry,
  threads: ReadonlyMap<string, FoldedThread>,
  reading: ThreadMarkupReading,
): Array<QuestionRecord> => {
  const sources = questionSources(reading.structure, registry);
  const records = reduceQuestions({
    sources,
    projection: reading.projection,
    byId: reading.byId,
    spoken: reading.spoken,
    registry,
    dropped: new Set(),
    settledAway: new Set(),
    revision: null,
    events,
  });

  const asking = new Set(sources.asking.map(([{ attrs }]) => attrs.id));
  for (const record of records) {
    const source = record.source.id;
    record.thread = reading.threadByWidget.get(source) ?? null;
    record.message = reading.structure.messageByWidget.get(source) ?? null;
    if (record.prompt.text) continue;
    // Options with no name of their own are asked in the words of their message.
    const fragment = reading.structure.fragments.get(record.message ?? "");
    if (fragment === undefined) continue;
    const { text, owner } = pagePassages(fragment, registry);
    const said = [...owner.keys()].filter(
      (at) => !owner[at]!.some((id) => asking.has(id)),
    );
    record.prompt = {
      ...record.prompt,
      text: collapse(said.map((at) => text[at]).join("")),
    };
  }

  const first = new Map<string, string>();
  const newest = new Map<string, readonly [string, FoldedMessage]>();
  for (const [identity, thread] of threads) {
    for (const message of thread.msgs) {
      if (message.question !== undefined) {
        for (const question of questionIds(message)) {
          if (!first.has(question)) first.set(question, message.text ?? "");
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
      message: message.id,
      prompt: { text: first.get(question) ?? "", target: null },
      answer: null,
      end: null,
      ...on("user"),
    });
  }

  const readings = new Map<string, ThreadAnswers>();
  for (const record of records) {
    const tid = record.thread!;
    const thread = threads.get(tid)!;
    const answers = getOrInsert(readings, tid, () => new ThreadAnswers(thread));
    const inWords = answeredInWords(record);
    const asked = answers.seq(record.message!);
    let closed: number | null = null;
    for (const closing of thread.closings) {
      const place = Predicate.isNumber(closing.seq) ? closing.seq : Infinity;
      if (place > asked && (closed === null || place < closed)) closed = place;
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
  return records.map(toQuestionRecord);
};

// --- `DocumentReading` (`src/leaf/records/document_reading.py`) ---

export interface DocumentReading {
  readonly document: SourceDocument;
  readonly projection: StateProjection;
  readonly questions: ReadonlyArray<QuestionRecord>;
  readonly within: ReadonlyMap<string, ReadonlyArray<string>>;
}

export const readDocument = (
  page: PageReading,
  threads: ReadonlyMap<string, FoldedThread>,
): DocumentReading => {
  const passages = page.reading.decidedPassages(
    retirementOutcomes(page.projection.actions),
  );
  const dropped = new Set<string>([
    ...passages.retired.keys(),
    ...passages.gone.keys(),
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
    settledAway: new Set(passages.gone.keys()),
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
