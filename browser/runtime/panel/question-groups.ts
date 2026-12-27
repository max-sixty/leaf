/* Questions' one order: where each item stands on the page, the groups its list draws
   them in, and the user's choice among those groupings. The list and the question walk
   both read it, so successive presses of `q` reach successive rows. The layout the user
   chose for Tasks, the other list, is kept beside the grouping.

   Experimental: change these freely. */
import { Atom, Schema } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import type { AtomRead } from "../base/state-atom.js";
import { inChrome } from "../base/ui-marks.js";
import type { Inline } from "../lib/inline.js";
import { byRenderedOrder } from "../lib/shadow-tree.js";
import { addressableLabelWith } from "../readings/addressable-names.js";
import { answeredInWords } from "../records/questions/model.js";
import { questionWord } from "../records/questions/answer.js";
import { partOver, resolveThreadPlace } from "../records/thread/placement.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { questionPlace, subjectPlace, workAtom } from "../records/work/place.js";
import { preference } from "../state/storage.js";
import {
  planAtom,
  workListsAtom,
  type CurrentWorkListItem as WorkListItem,
  type PlanStep,
} from "../state/work-list-api.js";
import { asksQuestion, itemNoun } from "../state/work-lists.js";
import { isTask, type Question } from "../state/work/source.js";
import type { ServedSubject } from "../../types/contract.js";
import { workListTitleWith } from "./work-list-title.js";

type Stop =
  | { kind: "question"; id: string; thread: string | null; question: Question }
  | { kind: "thread"; id: string; thread: string; message: string | null }
  | { kind: "subject"; id: string; subject: ServedSubject; thread: null };
export type QuestionStop = Stop & { key: string; noun: string };
type Seat = {
  stop: QuestionStop;
  place: Element | null;
  heading: Element | null;
};
type Grouping = "place" | "kind" | "plan";
// The records each card Questions draws carries beside its own, by their ids.
type Carrying = ReadonlyMap<string, readonly string[]>;
const NO_CARDS: Carrying = new Map();

const NOUNS = Object.freeze({
  thread: "Thread",
  subject: "Update",
});
// What a stop is called: a question by its widget's own word, else by where it is arrived
// at, but a task the agent opened itself is a Task rather than the Update a subject's
// stop otherwise is.
const nounOf = (item: WorkListItem, stop: Stop) =>
  asksQuestion(item)
    ? questionWord(item.record)
    : stop.kind === "subject" && itemNoun(item) === "task"
      ? "Task"
      : stop.kind === "question"
        ? questionWord(stop.question)
        : NOUNS[stop.kind];

// Where an item of either list, or one that is done, is arrived at: a question by its
// own id, but in a thread only a widget's answered by its controls, since a question
// asked in words is arrived at, like anything else there, by the thread it stands in;
// or else where its subject stands (`subjectPlace`), as an action
// handed back is arrived at on the widget it was made on and the agent's own task at
// its element.
const stopOf = (item: WorkListItem): Stop =>
  asksQuestion(item) && (item.thread === null || item.record.source.kind === "widget")
    ? {
        kind: "question",
        id: item.id,
        thread: item.thread,
        question: item.record,
      }
    : item.thread !== null
      ? {
          kind: "thread",
          id: item.thread,
          thread: item.thread,
          message: answeredInWords(item.record) ? item.record.message : null,
        }
      : {
          kind: "subject",
          id: item.subject.kind === "page" ? item.subject.kind : item.subject.id,
          subject: item.subject,
          thread: null,
        };

// An item as the walk reads it: where it is arrived at, the key the walk's position
// names that stop by, and the word By kind groups it under. A question card reads the
// same, so it knows when the walk stands on it.
export function questionStop(item: WorkListItem): QuestionStop {
  const stop = stopOf(item);
  return { ...stop, key: `${stop.kind}:${stop.id}`, noun: nounOf(item, stop) };
}

// Questions' groupings, in the order its chooser offers them, and the one the user chose.
export const QUESTION_GROUPINGS: readonly Grouping[] = Object.freeze([
  "place",
  "kind",
  "plan",
]);
export const chosenGrouping = preference({
  key: "lf-question-grouping",
  schema: Schema.NullOr(Schema.Literals(QUESTION_GROUPINGS)),
  defaultValue: () => null,
});
/** The grouping the user chooses for Questions, one of `QUESTION_GROUPINGS` by its name. */
export function chooseGrouping(name: string) {
  const grouping = QUESTION_GROUPINGS.find((one) => one === name);
  if (grouping) documentRuntime.registry.set(chosenGrouping, grouping);
}
export const AGENT_LAYOUTS = Object.freeze(["list", "summary"] as const);
// How Tasks lays its list out, kept for every page as the chrome the user arranges is.
export const agentLayout = preference({
  key: "lf-tasks-layout",
  schema: Schema.Literals(AGENT_LAYOUTS),
  defaultValue: () => "list" as const,
});
/** The layout the user chooses for Tasks, one of `AGENT_LAYOUTS` by its name. */
export function layOutAgentList(name: string) {
  const layout = AGENT_LAYOUTS.find((one) => one === name);
  if (layout) documentRuntime.registry.set(agentLayout, layout);
}
export const groupingLabel = (grouping: Grouping, agent: string) =>
  grouping === "plan" ? `By ${agent}` : grouping === "kind" ? "By kind" : "By place";
// The ids of a plan step's record and of those under it, in the plan's order; and
// whether any of them is a question asked of the user, answered or not.
const namedIn = (step: PlanStep): string[] => [
  step.record.id,
  ...step.steps.flatMap(namedIn),
];
const givesUser = (step: PlanStep): boolean =>
  !isTask(step.record) || step.steps.some(givesUser);

// Key a stop's page placement by a small plain record (`Equal.equals` compares it
// structurally without carrying full `WorkListItem`/`Question | Task` payloads) and
// resolve every stop's element through one lookup (`placeElement`).
type PlaceKey =
  | Readonly<{ kind: "thread"; thread: string }>
  | Readonly<{ kind: "question"; id: string }>
  | Readonly<{ kind: "subject"; subject: ServedSubject }>;

const placeKey = (stop: Stop): PlaceKey =>
  stop.thread !== null
    ? { kind: "thread", thread: stop.thread }
    : stop.kind === "question"
      ? { kind: "question", id: stop.id }
      : { kind: "subject", subject: stop.subject };

// Where a stop stands, read through `get`, which follows what finds it: placement for
// a thread, and the element an id finds for a widget's question or a subject.
const placeElement = (get: AtomRead, key: PlaceKey): Element | null => {
  if (key.kind === "thread")
    return resolveThreadPlace(get, threadNamed(key.thread, get(threadStateAtom)));
  if (key.kind === "question") {
    const questions = get(workAtom);
    const record = questions.byId.get(key.id);
    return record ? questionPlace(record, questions, null, get).node : null;
  }
  return subjectPlace(key.subject, get);
};

export const stopElement = (get: AtomRead, stop: QuestionStop) =>
  placeElement(get, placeKey(stop));

// Each stop's placement and enclosing heading, one atom per stop key, shared by
// Questions' groups and rows and the walk's stops.
const seatPlaceAtom = Atom.family((key: PlaceKey) =>
  Atom.make((get) => {
    const at = placeElement(get, key);
    const place = at?.isConnected && !inChrome(at) ? at : null;
    return { place, heading: place ? partOver(get, place) : null };
  }),
);
/** Where `item` is arrived at, and where that stands on the page. */
export function seatOf(get: AtomRead, item: WorkListItem): Seat {
  const stop = questionStop(item);
  return { stop, ...get(seatPlaceAtom(placeKey(stop))) };
}

// Items of any list in the walk's order: by where each is arrived at on the page, and
// those with no place there after, in the list's own order.
const inWalkOrder = <T extends WorkListItem>(get: AtomRead, items: readonly T[]) =>
  byRenderedOrder(items, (item) => seatOf(get, item).place);

// How Questions groups now: the user's choice, else By <agent> where an open goal gives
// the user a step, which stays so as the user answers it, else By place.
export const groupingWith = (get: AtomRead) =>
  get(chosenGrouping) ??
  (get(planAtom).some((goal) => goal.open && givesUser(goal)) ? "plan" : "place");
// What the heading of the part of the page an item stands in says.
export const placeWith = (get: AtomRead, item: WorkListItem): Inline => {
  const { heading } = seatOf(get, item);
  return heading ? addressableLabelWith(get, heading) : "";
};
// Every question on the page, whoever it waits on, and the user's tasks, in the order the
// page's state lists them, but for a question another's row carries.
export function heldQuestions(get: AtomRead): WorkListItem[] {
  const { questions, done } = get(workListsAtom);
  const listed = [...questions, ...done.filter(({ owner }) => owner === "user")];
  const rows = new Map(listed.map((item) => [item.id, item]));
  const joined = new Set(questions.flatMap(({ also }) => also));
  return get(workAtom).all.flatMap((record): WorkListItem[] => {
    const row = rows.get(record.id);
    if (row || isTask(record) || joined.has(record.id)) return row ? [row] : [];
    const { id, thread } = record;
    return [
      {
        kind: "question",
        id,
        owner: "user",
        subject: { kind: "page" },
        thread,
        also: [],
        workflow: null,
        record,
      },
    ];
  });
}
// `items` in Questions' groups (`grouping`), each a `title` over its items, and `leads`,
// the items that lead their walk stops: the list's one order, which the walk follows
// too. The groups and their order are read from what waits on the user, what has ended
// (`heldQuestions`) and what `items` adds, not from which items remain, so the list, which keeps an answered item in its seat, and the walk, which steps over it,
// stand in one order: a plan's goals in the plan's order, else each group where the
// first item it holds comes in page order. A group's items stand by their steps' order
// in a goal, else in page order. Items arrived at in one place, such as a question in a
// thread and an update to send again there, are one stop of the walk, so they stand
// together in the first of their groups. A list leaves out of that order what it draws
// on another item's card (`carrying`, the record ids each card carries), so a question
// a decision's card carries, standing on a row of its own once the decision is
// answered, moves no group while the card holds it.
export function questionGroupsWith(
  get: AtomRead,
  items: readonly WorkListItem[],
  by: Grouping,
  carrying: Carrying = NO_CARDS,
) {
  const shown = new Set(items.map((item) => item.id));
  const carried = new Set([...carrying.values()].flat());
  // A question waiting on the agent is on no list, so it orders only the walk's groups.
  const unlisted = ({ record }: WorkListItem) => record.next_actor === "agent";
  const held = heldQuestions(get).filter(
    (item) => shown.has(item.id) || !(carried.has(item.id) || unlisted(item)),
  );
  const keyed = new Map([...held, ...items].map((item) => [item.id, item]));
  const basis = inWalkOrder(get, [...keyed.values()]);
  type Group = {
    key: string;
    title: Inline;
    order: number;
    named: string[] | null;
    held: { rank: number; items: WorkListItem[] }[];
  };
  const groups = new Map<string, Group>();
  function group(key: string, title: Inline, named: string[] | null = null) {
    const previous = groups.get(key);
    if (previous) return previous;
    const created: Group = { key, title, order: groups.size, named, held: [] };
    groups.set(key, created);
    return created;
  }
  const planGroups = (by === "plan" ? get(planAtom) : []).map((goal) =>
    group(`goal:${goal.record.id}`, workListTitleWith(get, goal.record), namedIn(goal)),
  );
  const unplanned = by === "plan" ? group("goal:", "Not in the plan") : null;
  // A row stands under the goal of any question its card carries, as a page's question
  // carries the one a thread about it asks.
  const idsOf = ({ id, also }: WorkListItem) => [
    id,
    ...also,
    ...(carrying.get(id) ?? []),
  ];
  const groupOf = (item: WorkListItem) => {
    if (unplanned)
      return (
        planGroups.find(({ named }) => idsOf(item).some((id) => named?.includes(id))) ??
        unplanned
      );
    if (by === "kind") {
      const noun = seatOf(get, item).stop.noun;
      return group(`kind:${noun}`, noun);
    }
    const { heading } = seatOf(get, item);
    return group(
      placeRuns.get(item.id)!,
      heading ? addressableLabelWith(get, heading) : "The whole page",
    );
  };
  // By place, a group is a run of items standing under one heading in page order, so
  // a part the page returns to after another heads a second group, and the groups
  // never take a row back up the page.
  const placeRuns = new Map<string, string>();
  if (by === "place") {
    let previous: Element | null | undefined;
    let runs = 0;
    for (const item of basis) {
      const { heading } = seatOf(get, item);
      if (heading !== previous) runs += 1;
      previous = heading;
      placeRuns.set(item.id, `place:${runs}`);
    }
  }
  // The basis establishes group order before the visible items select their seats.
  // A kind stands where the list first shows it, whichever question the walk adds.
  for (const item of basis) if (by !== "kind" || !unlisted(item)) groupOf(item);
  const stops = new Map<string, { at: number; items: WorkListItem[] }>();
  basis.forEach((item, at) => {
    const key = seatOf(get, item).stop.key;
    const previous = stops.get(key);
    if (previous) previous.items.push(item);
    else stops.set(key, { at, items: [item] });
  });
  const leads = new Set<WorkListItem>();
  for (const stop of stops.values()) {
    const listed = stop.items.filter((item) => shown.has(item.id));
    const lead = listed[0];
    if (!lead) continue;
    leads.add(lead);
    const seat = stop.items
      .map(groupOf)
      .reduce(
        (first, next) => (next.order < first.order ? next : first),
        groupOf(lead),
      );
    const named = seat.named;
    const rank = named
      ? Math.min(
          ...stop.items
            .flatMap(idsOf)
            .map((id) => named.indexOf(id))
            .filter((at) => at >= 0),
        )
      : stop.at;
    seat.held.push({ rank, items: listed });
  }
  return [...groups.values()]
    .filter((group) => group.held.length)
    .map((group) => ({
      key: group.key,
      title: group.title,
      items: group.held.sort((a, b) => a.rank - b.rank).flatMap((stop) => stop.items),
      leads,
    }));
}

/** Whether arriving at an item takes the user somewhere its card doesn't already offer:
 *  its place on the page, a widget in a thread the page draws no passage for, or the
 *  message that asks it. */
export const arrivesAtWith = (get: AtomRead, item: WorkListItem) => {
  const stop = stopOf(item);
  return (
    Boolean(seatOf(get, item).place) ||
    (stop.kind === "thread" && Boolean(stop.message)) ||
    (stop.kind === "question" && stop.thread !== null)
  );
};
