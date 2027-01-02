/**
 * Page and thread question folds, task gating, discussion attribution, and
 * `pageQuestions`.
 *
 * Pure TypeScript functions with zero I/O or global caches.
 */
import { Predicate, type Types } from "effect";
import { excerptWords } from "../../browser/runtime/lib/text-format";
import {
  SUGGESTION,
  retiredSlot,
  suggestionWord,
} from "../../browser/runtime/shared/suggestion";
import { answeredInWords, ended, on } from "../../browser/runtime/shared/work-status";
import { getOrInsert } from "../platform/util";
import { collapse, pagePassages } from "../source/passages";
import { type QuestionSources, asks, questionSources } from "../source/reading";
import { type ComposedRegistry, elementDeclaration } from "../source/registry";
import {
  type EventMap,
  type EventRecord,
  type FoldedMessage,
  type ServedAnchor,
  withdrawnIds,
} from "./events";
import { ownWords } from "./facts";
import {
  type PageReading,
  type StateProjection,
  type ThreadMarkupReading,
  onceAsked,
  foldedValue,
  retirementOutcomes,
} from "./projection";
import type { ServedQuestion } from "./served-readings";
import {
  type DistributiveOmit,
  type WorkRecord,
  eventReference,
  isOpen,
} from "./work-status";
import {
  type FoldedThread,
  coordinateKey,
  removedPicks,
  unansweredAgentTurn,
  updatesToAnswer,
} from "./threads";

/** A question as it is served, before `answered` is read off its standing. */
export type QuestionRecord = Types.Mutable<
  DistributiveOmit<ServedQuestion, "answered">
>;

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

const settleByWords = (record: QuestionRecord, answer: FoldedMessage | null): void => {
  if (answer === null) return;
  Object.assign(record, ended("done"));
  const { text, emoji } = answer;
  record.answer = {
    value: {
      ...(text !== undefined ? { text } : {}),
      ...(emoji !== undefined ? { emoji } : {}),
    },
    ...((text ?? emoji) ? { summary: (text ?? emoji)! } : {}),
    event: eventReference(answer),
  };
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

/** The questions among `records` that a thread at a given anchor is about. */
export const discussedBy = <T extends WorkRecord>(
  records: ReadonlyArray<T>,
  within: ReadonlyMap<string, ReadonlyArray<string>>,
): ((anchor: LiveAnchor) => Array<T>) => {
  const items = new Map<string, Array<T>>();
  const grouped = new Map<string, Array<T>>();

  for (const record of records) {
    const sourceId = record.source.id;
    getOrInsert(items, sourceId, () => []).push(record);
    if (record.prompt.target !== null) {
      getOrInsert(grouped, record.prompt.target, () => []).push(record);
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
    const drawn = Object.hasOwn(anchor, "item") || Object.hasOwn(anchor, "part");
    return about(anchor).filter((record) =>
      record.source.id === element
        ? !drawn
        : !(within.get(element)?.includes(record.source.id) && answersEach(record)),
    );
  };
};

/**
 * Each thread's id and the questions that `about` reads from its anchor; a thread with no
 * element has none.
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

const NAMED_QUESTION_CHARS = 120;

/** A question as the agent is told which stand open: its id and its first words. */
export const namedQuestion = (record: QuestionRecord) => ({
  id: record.id,
  text: excerptWords(record.prompt.text, NAMED_QUESTION_CHARS),
});

/** Hand each open question that a thread at one of `anchors` holds to the agent. */
const markDiscussed = (
  records: ReadonlyArray<QuestionRecord>,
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
  records: ReadonlyArray<QuestionRecord>,
  openOwnTasks: ReadonlyArray<
    Readonly<{ readonly blocks?: ReadonlyArray<string> | undefined }>
  >,
): void => {
  const gated = new Set<string>();
  for (const task of openOwnTasks) {
    for (const target of task.blocks ?? []) gated.add(target);
  }
  if (gated.size === 0) return;
  for (const record of records) {
    if (gated.has(record.id) && record.next_actor === "user") {
      record.next_actor = "agent";
    }
  }
};

const reduceQuestions = (params: {
  readonly sources: QuestionSources;
  readonly projection: StateProjection;
  readonly registry: ComposedRegistry;
  readonly dropped: ReadonlySet<string>;
  readonly settledAway: ReadonlySet<string>;
  readonly revision: number | null;
  readonly events: ReadonlyArray<EventRecord>;
  readonly placeOf: (
    unit: string,
  ) =>
    | { readonly thread: null; readonly message: null }
    | { readonly thread: string; readonly message: string };
}): Array<QuestionRecord> => {
  const {
    sources,
    projection,
    registry,
    dropped,
    settledAway,
    revision,
    events,
    placeOf,
  } = params;

  const asked = onceAsked(events, revision);

  const records: Array<QuestionRecord> = [];
  for (const [record, shown] of sources.asking) {
    const unit = record.attrs.id;
    if (unit === undefined || unit.length === 0) continue;
    const exists = !(dropped.has(unit) || shown);
    const localAsks = asks(record, registry);
    const local = exists && localAsks;
    const { question: verb, verbs } = elementDeclaration(registry, record.tag)!;
    const spec = verbs![verb!]!;
    const held = projection.actions.get(coordinateKey([unit, unit, verb!]))?.event;
    const answer =
      held?.kind === "action" && held.meaning.answer !== undefined ? held : null;
    const isAnswered = answer !== null;

    if (!exists && !(settledAway.has(unit) && isAnswered)) continue;
    if (!localAsks && !asked.has(unit) && !isAnswered) continue;

    const stands = isAnswered ? ended("done") : local ? on("user") : ended("dropped");
    const prompt = sources.prompts.get(unit)!;

    records.push({
      id: `widget:${unit}`,
      source: { kind: "widget", id: unit, tag: record.tag },
      ...placeOf(unit),
      prompt: { text: prompt.text, target: prompt.target },
      answer: answer && {
        value: spec.record ? foldedValue(answer, spec) : answer.detail,
        event: eventReference(answer),
        ...(ownWords(answer).length > 0 ? { words: ownWords(answer) } : {}),
        ...(Object.keys(removedPicks(answer)).length > 0
          ? { removed: removedPicks(answer) }
          : {}),
        ...(answer.summary !== undefined ? { summary: answer.summary } : {}),
      },
      end: null,
      ...stands,
    });
  }
  return records;
};

/**
 * The user's decisions on suggestions this page no longer holds, since a revision wrote
 * each into its prose: the last standing on each, which says itself what it decided and
 * where (`facts.change`).
 */
export const foldedDecisions = (
  page: PageReading,
): ReadonlyArray<EventMap["action"]> => {
  const withdrawn = withdrawnIds(page.events);
  const last = new Map<string, EventMap["action"]>();
  for (const event of page.events) {
    if (
      event.kind === "action" &&
      event.facts?.change !== undefined &&
      !withdrawn.has(event.id) &&
      !page.document.byId.has(event.widget)
    ) {
      last.set(event.widget, event);
    }
  }
  return [...last.values()];
};

const FOLDED_WORDS_CHARS = 120;

/** What a suggestion proposed, in a line: from the first word that differs, since a
 * rewritten paragraph often opens as it did before. */
const proposed = (old: string, put: string): string => {
  const [was, now] = [old.split(" "), put.split(" ")];
  const differs = now.findIndex((word, at) => word !== was[at]);
  const from = old && put ? Math.max(0, differs) : 0;
  return [was, now]
    .map((words) => words.slice(from).join(" "))
    .filter((words) => words.length > 0)
    .map((words) => (from > 0 ? "…" : "") + excerptWords(words, FOLDED_WORDS_CHARS))
    .join(" → ");
};

const foldedRecord = (event: EventMap["action"]): QuestionRecord => {
  const { old, new: put, element, prefix, suffix } = event.facts!.change!;
  const accepted = retiredSlot(event.detail["outcome"]) === "lf-old";
  const stays = accepted ? put : old;
  // A cut leaves no words of its own, so it stands at those beside it.
  const beside = suffix.length > prefix.length ? suffix : prefix;
  return {
    id: `widget:${event.widget}`,
    source: { kind: "widget", id: event.widget, tag: SUGGESTION },
    thread: null,
    message: null,
    prompt: { text: proposed(old, put), target: null },
    answer: {
      value: event.detail,
      event: eventReference(event),
      summary: `${accepted ? "Accepted" : "Rejected"} ${suggestionWord(old, put)}`,
    },
    end: null,
    passage: {
      element,
      quote: stays || beside || old || put,
      ...(stays ? { prefix, suffix } : {}),
    },
    ...ended("done"),
  };
};

/** The questions the page's document asks, and those a revision wrote the answer to into
 * its prose (`foldedDecisions`). */
export const pageQuestions = (
  page: PageReading,
  threads: ReadonlyMap<string, FoldedThread>,
): ReadonlyArray<QuestionRecord> => {
  const passages = page.reading.decidedPassages(
    retirementOutcomes(page.projection.actions),
  );
  const settledAway = new Set(passages.gone.keys());
  const records = reduceQuestions({
    sources: page.reading.questionSources,
    projection: page.projection,
    registry: page.registry,
    dropped: new Set([...passages.retired.keys(), ...settledAway]),
    settledAway,
    revision: page.revision,
    events: page.events,
    placeOf: () => ({ thread: null, message: null }),
  });
  markDiscussed(records, anchorsWithAgent(threads), page.within, page.registry);
  return [...records, ...foldedDecisions(page).map(foldedRecord)];
};

/** What follows a message in its thread. */
interface Following {
  readonly seq: number;
  /** The user's first words after it. */
  readonly answer: FoldedMessage | null;
  /** Where the thread first closed after it. */
  readonly closed: number | null;
}

const followings = (thread: FoldedThread): Map<string, Following> => {
  const out = new Map<string, Following>();
  const closings = thread.closings.map((closing) => closing.seq);
  let answer: FoldedMessage | null = null;
  let closed: number | null = null;
  for (const message of thread.msgs.toReversed()) {
    while (closings.length > 0 && closings.at(-1)! > message.seq) {
      closed = closings.pop()!;
    }
    out.set(message.id, { seq: message.seq, answer, closed });
    if (
      message.author === "user" &&
      Boolean(message.text || message.emoji) &&
      !message.progress
    ) {
      answer = message;
    }
  }
  return out;
};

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
    registry,
    dropped: new Set(),
    settledAway: new Set(),
    revision: null,
    events,
    placeOf: (unit) => ({
      thread: reading.threadByWidget.get(unit)!,
      message: reading.structure.messageByWidget.get(unit)!,
    }),
  });

  const asking = new Set(sources.asking.map(([{ attrs }]) => attrs.id));
  for (const record of records) {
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

  const readings = new Map<
    string,
    { readonly after: Map<string, Following>; readonly owed: EventRecord | null }
  >();
  for (const record of records) {
    const tid = record.thread!;
    const thread = threads.get(tid)!;
    const { after, owed } = getOrInsert(readings, tid, () => ({
      after: followings(thread),
      owed: unansweredAgentTurn(thread),
    }));
    const inWords = answeredInWords(record);
    const { seq: asked, answer, closed } = after.get(record.message!)!;
    if (isOpen(record) && inWords) {
      if (closed === null || (answer !== null && answer.seq < closed)) {
        settleByWords(record, answer);
      }
    }
    if (record.next_actor === null) continue;
    if (closed !== null) {
      record.next_actor = null;
    } else if (!inWords && owed !== null && owed.seq > asked) {
      record.next_actor = "agent";
    }
  }
  return records;
};
