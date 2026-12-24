/* The question walk: `q` and Shift+`q` page through everything waiting on the user,
   in the order the floating panel's Questions view lists it (`groupsOf`). The view opens
   with `g Q`, as Threads opens with `g T` and `t` walks the threads.

   Questions groups its items one of three ways, which the user picks at the view's foot
   and the browser keeps for every page (state/storage.js, `preference`): By place, under what
   names the part of the page each stands in (records/thread/placement.js, `partOver`); By kind,
   under a word for what each is (`questionStop`); and By <agent>, under the agent's goals
   they opened under, those in no goal last. Until the user picks, an open goal that gives
   the user a step groups By <agent>, else By place. The walk steps
   through the groups' items in the list's one order (`groupsOf`), so successive
   presses reach successive rows. The user chose these groupings over Leaf
   ordering by what the plan waits on, an agent's note with picks, and a priority on
   every question, each needing a new contract or a guess. By place, a group is a run of
   items under one heading in page order, so a part the page returns to after another
   heads a second group and successive presses go down the page. A step from where the
   user reads goes to the first item in that order after their place (`stepFrom`),
   which under By kind or By <agent> may not be the nearest one below.

   What waits on the user is the application's one reading, `work_lists.questions`
   (the server's `served_state.work_lists`, with this tab's sends placed against it): each
   open question on the user, each thread holding a resend, and each page widget action
   handed back to them. The walk does not decide membership; it stops once at each place a
   question is arrived at, so a thread holding an open question is reached as that
   question. `t` still walks every open thread (navigation.js).

   Arrival belongs to the item's owner, so the walk adds no arrival of its own beside
   theirs: a question arrives through the question view's `arriveAtRecord`, at the
   place records/work/place.js gives it; a thread through the t/T walk's own (navigation.js, `arriveAtThread`), so it lands
   wherever that walk lands. Only what is no question the page places has no owner
   that arrives at it, a page widget action handed back to the user or a Tasks
   card's task, so travel's `arrive` puts the user where its subject stands
   (`subjectPlace`). A question card's Show arrives through the same
   function (`arriveAtItem`), for an item on either list or one that is done, and
   offers itself where that arrival goes anywhere (`arrivesAtWith`).

   A walk starts from the user's place, and steps off a stop only where the user is on
   it, by the rule every walk shares (records/current-target.js, `walkOrigin` and `stepFrom`).
   The chrome is a binding badge, not a page position, so its controls do not become
   the walk's origin. The user is on a question when their current location is in
   its place (`questionHolding`, records/current-target.js) or on its Questions card
   (`QUESTION_CARD`), on a thread stop when they are in its thread (`currentLocationOrigin`,
   records/current-target.js), and on an action handed back when they are in its widget.

   The walk's position marks each of its stops, in its order, so the panel draws a pip
   per stop as it does for the thread walk (records/walk-position.js, `StopMark`). Every
   stop waits on the user, so each pip is the user's mark, with the dot of its thread's
   news where the stop stands in a thread (`stopsAmong`). The user asked for the thread
   walk's pips on this walk too.

   With nothing waiting on the user, a press of `q` or Shift+`q` says so in the panel's
   seat (transport/notifications.js, `notice`), as every walk with nothing to step through does
   (dom/keyboard/AGENTS.md, "Page grammar"); the reading that empties the list announces it
   to the live region and confirms on the Leaf icon (host/semantic-news.js).

   The walk opens what answers each item it reaches: a thread opens, and a widget's
   controls stand at its place. Everything on the user's list is answered there, by
   the widget's own controls or a reply in the thread, so the walk adds no control of
   its own (`questions.py`).

   Page order is each question's place in the page as rendered: a question's own
   element (records/work/place.js), or its thread's passage for a question seated in
   a thread; a thread's passage; the widget an action was made on. An item with no place
   on the page, a general thread or one whose passage is gone, comes after every placed one in the list's own order, as the t/T walk reaches
   such threads from its list's ends. A step past either end comes round to the other.
   Each grouping orders its items within a group by page order (`inWalkOrder`), but a
   goal's by its steps' order.

   The walk can also step within one region of the page (`Navigate`, as an
   `lf-tally`'s Next question presses it): its stops are then the questions waiting on the
   user that the region holds (`readWork(get, region)`, records/work/place.js), stepped by
   the same current location and page order, and its position counts them alone. A press
   from outside the region, such as one on the tally's own control above it, counts from
   the question the user last went to, if it is in the region: Tab and Shift+Tab pass over
   what they cross on the way to the control, so they keep it, while any other move the
   user makes ends it. Without one it counts from what they see of the region, the block
   they read there (readings/reading-place.js, `readingBlock`) or a stop in view ahead of
   it (records/current-target.js, `stepFrom`), as a place they are at without being on it,
   and with none in sight it counts from where they are. That question, kept by identity
   so a revision replacing its node keeps it, is the one place this walk keeps, and only
   this case reads it: anywhere else the user's own place decides.

   Experimental: the lists and the walk over them are new, and their shape is
   expected to change a lot. Change them freely.
*/
import { alreadyShown } from "../readings/landing-scroll.js";
import { type Step } from "../dom/keyboard/bindings.js";
import {
  Atom,
  AtomRegistry,
  Command,
  Context,
  Effect,
  Equal,
  Html,
  Layer,
  ListNavigation,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { KeyScope } from "../dom/keyboard/key-reading.js";
import { registered } from "../lib/effect-helpers.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { onCurrentLocation } from "../dom/focus.js";
import {
  questionHolding,
  questionIn,
  placeOf,
  currentLocationOrigin,
  locationAt,
  questionAsked,
  stepFrom,
  stepWalk,
  walkCursorHolds,
  walkOrigin,
  type WalkOrigin,
} from "../records/current-target.js";
import { readingBlock } from "../readings/reading-place.js";
import { readingRegionFor } from "../readings/reading-regions.js";
import { byRenderedOrder, under, closestAcross } from "../lib/shadow-tree.js";
import type { Question } from "../state/work/source.js";
import { QUESTION_CARD } from "../records/questions/view-elements.js";
import { questionEnding, questionWord } from "../records/questions/answer.js";
import { answeredInWords } from "../records/questions/model.js";
import {
  questionPlace,
  workAtom,
  readWork,
  subjectPlace,
} from "../records/work/place.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import {
  questionsCountAtom,
  planAtom,
  workListsAtom,
  type CurrentWorkListItem,
  type WorkLists,
  type PlanStep,
} from "../state/work-list-api.js";
import { asksQuestion, emptyWorkList, itemNoun } from "../state/work-lists.js";
import { partOver, resolveThreadPlace } from "../records/thread/placement.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { addressableLabelWith } from "../readings/addressable-names.js";
import type { Inline } from "../lib/inline.js";
import { preference } from "../state/storage.js";
import {
  isTask,
  questionPlaceNames,
  type QuestionPlaceNames,
} from "../state/work/source.js";
import { retainUserIntent } from "../dom/user-intent.js";
import {
  beginWalk,
  retireWalk,
  type StopMark,
  type WalkPosition,
} from "../records/walk-position.js";
import { objectIds } from "../base/ids.js";
import { workListTitleWith } from "./work-list-title.js";
import { isNews } from "../state/thread/model.js";
import { prepareNavigationStep } from "../records/history.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import { inChrome, MESSAGE_BODY } from "../base/ui-marks.js";
import type { ServedSubject } from "../../types/contract.js";
import type { Arrive } from "../dom/arrival-plan.js";
import type { createQuestionView } from "../records/questions/view.js";
import type { createNavigation } from "./navigation.js";

type WorkListItem = CurrentWorkListItem;
type Origin = WalkOrigin;
type Stop =
  | { kind: "question"; id: string; thread: string | null; question: Question }
  | { kind: "thread"; id: string; thread: string; message: string | null }
  | { kind: "subject"; id: string; subject: ServedSubject; thread: null };
type QuestionStop = Stop & { key: string; noun: string };
type PlacedStop = QuestionStop & { place: Element | null };
// A walk's stops, each one's pip, and the records its question stops stand for and
// their place names.
type Stops = {
  list: readonly PlacedStop[];
  marks: readonly StopMark[];
  records: readonly Question[];
  placeNames: QuestionPlaceNames;
};
type Seat = { stop: QuestionStop; place: Element | null; heading: Element | null };
type Grouping = "place" | "kind" | "plan";
// The records each card Questions draws carries beside its own, by their ids.
type Carrying = ReadonlyMap<string, readonly string[]>;
const NO_CARDS: Carrying = new Map();

const regionId = objectIds();
// Each stop's pip (header): the user's mark, with its thread's news where it has any.
const QUESTION: StopMark = Object.freeze({
  mark: "user",
  unread: false,
  working: false,
});
const QUESTION_NEWS: StopMark = Object.freeze({ ...QUESTION, unread: true });

const NOUN = "Question";
const WITHIN = "here";
const QUESTION_WALK = [
  { command: "question.next", key: "q", title: "Next question" },
  { command: "question.previous", key: "Shift+q", title: "Previous question" },
] as const;
const QUESTION_WALK_KEYS = QUESTION_WALK.map(({ key }) => key);
export const NEXT_QUESTION = Object.freeze({
  action: "next-question",
  command: QUESTION_WALK[0].command,
  tone: "user" as const,
});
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

// The whole page's list, which a tally's Next question, walking one region, is not. The
// same shape as the thread walk: it moves the user from item to item rather than down
// a level, so the current scope lets go of whichever one they end on. An item reached
// through the panel leaves the panel a level of its own on the way out, whether this
// walk opened it or the user already had it.
const QuestionWalkScope = UiAtom.share(
  Atom.make((): KeyScope => ({
    scope: "page",
    stands: "page",
    title: null,
    rows: QUESTION_WALK.map(({ command, key, title }) => ({
      command,
      title,
      keys: [key],
      does: "runs",
      repeat: true,
      travels: true,
    })),
  })).pipe(Atom.withEquality(Equal.equals)),
  { name: "QuestionWalkScope", schema: KeyScope },
);

/** A press of the question walk: a step through Questions' list in `dir` where it holds
 *  something, or word that it holds nothing. */
class WalkQuestions extends Command.Service<WalkQuestions>()("leaf/WalkQuestions", {
  args: { dir: Schema.Literals([1, -1]) },
}) {}
/** The question walk, as the application makes it with the chrome's other controllers,
 *  which the Layers that reach it require. */
export class QuestionWalk extends Context.Service<
  QuestionWalk,
  ReturnType<typeof createQuestionWalk>
>()("leaf/QuestionWalk") {}
/** The question walk's Command, from the walk (`QuestionWalk`). */
export const walkQuestionsLayer = WalkQuestions.toLayer(
  Effect.gen(function* () {
    const walks = yield* QuestionWalk;
    const registry = yield* AtomRegistry.AtomRegistry;
    const notifications = yield* Notifications;
    return ({ dir }) =>
      Effect.sync(() => {
        const reading = registry.get(workListsAtom);
        if (reading.questions.length) void walks.walk(dir);
        else notifications.notice(emptyWorkList(reading.phase, "user"));
      });
  }),
);
const QuestionWalkKeysMessage = UiSchema.TaggedEnum({
  Pressed: { command: Schema.String },
});
/** The question walk's keys, reported while the chrome draws them (document-root.js). */
export const QuestionWalkKeys = Html.component({
  name: "QuestionWalkKeys",
  model: Schema.Null,
  message: QuestionWalkKeysMessage,
  reads: { scope: QuestionWalkScope },
}).make({
  init: () => null,
  update: {
    // `KeyScopeRows` hands on only this scope's rows, so the command is one of the walk's.
    Pressed: ($, { command }) =>
      $.run(WalkQuestions.make({ dir: command === NEXT_QUESTION.command ? 1 : -1 })),
  },
  view: (h) =>
    KeyScopeRows(h, {
      props: { scope: h.reads.scope },
      onEmit: {
        Pressed: ({ command }) => QuestionWalkKeysMessage.Pressed({ command }),
      },
    }),
});

export function createQuestionWalk({
  arriveAtRecord,
  arriveAtThread,
  arrive,
}: {
  arriveAtRecord: ReturnType<typeof createQuestionView>["arriveAtRecord"];
  arriveAtThread: ReturnType<typeof createNavigation>["arriveAtThread"];
  arrive: Arrive;
}) {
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

  // Each stop's placement and enclosing heading, one atom per stop key, shared by
  // Questions' groups and rows and the walk's stops.
  const seatPlaceAtom = Atom.family((key: PlaceKey) =>
    Atom.make((get) => {
      const at = placeElement(get, key);
      const place = at?.isConnected && !inChrome(at) ? at : null;
      return { place, heading: place ? partOver(get, place) : null };
    }),
  );
  const seatsWith =
    (get: AtomRead) =>
    (item: WorkListItem): Seat => {
      const stop = questionStop(item);
      return { stop, ...get(seatPlaceAtom(placeKey(stop))) };
    };

  // Items of any list in the walk's order: by where each is arrived at on the page, and
  // those with no place there after, in the list's own order.
  const inWalkOrder = <T extends WorkListItem>(
    items: readonly T[],
    seatOf: (item: WorkListItem) => Seat,
  ) => byRenderedOrder(items, (item) => seatOf(item).place);

  // How Questions groups now: the user's choice, else By <agent> where an open goal gives
  // the user a step, which stays so as the user answers it, else By place.
  const groupingWith = (get: AtomRead) =>
    get(chosenGrouping) ??
    (get(planAtom).some((goal) => goal.open && givesUser(goal)) ? "plan" : "place");
  // What the heading of the part of the page an item stands in says.
  const placeWith = (get: AtomRead, item: WorkListItem): Inline => {
    const { heading } = seatsWith(get)(item);
    return heading ? addressableLabelWith(get, heading) : "";
  };
  // Everything Questions has held on this page: what waits on the user and what the user
  // finished. It only grows as they answer, so an order read from it holds still while
  // the list empties.
  const heldQuestions = (reading: WorkLists) => [
    ...reading.questions,
    ...reading.done.filter((item) => item.owner === "user"),
  ];
  // `items` in Questions' groups (`grouping`), each a `title` over its items, and `leads`,
  // the items that lead their walk stops: the list's one order, which the walk follows
  // too. The groups and their order are read from
  // everything Questions has held (`heldQuestions`), not from which items remain, so the
  // list, which keeps an answered item in its seat, and the walk, which steps over it,
  // stand in one order: a plan's goals in the plan's order, else each group where the
  // first item it holds comes in page order. A group's items stand by their steps' order
  // in a goal, else in page order. Items arrived at in one place, such as a question in a
  // thread and an update to send again there, are one stop of the walk, so they stand
  // together in the first of their groups. A list leaves out of that order what it draws
  // on another item's card (`carrying`, the record ids each card carries), so a question
  // a decision's card carries, standing on a row of its own once the decision is
  // answered, moves no group while the card holds it. The view reads its seats through
  // `get` (`seatsWith`), as the walk's stops do.
  const questionGroupsWith = (
    get: AtomRead,
    items: readonly WorkListItem[],
    by: Grouping,
    carrying: Carrying,
  ) => groupsOf(get, seatsWith(get), items, by, carrying);
  function groupsOf(
    get: AtomRead,
    seatOf: (item: WorkListItem) => Seat,
    items: readonly WorkListItem[],
    by: Grouping,
    carrying: Carrying,
  ) {
    const heldItems = heldQuestions(get(workListsAtom));
    const carried = new Set([...carrying.values()].flat());
    const keyed = new Map(
      [...heldItems.filter((item) => !carried.has(item.id)), ...items].map((item) => [
        item.id,
        item,
      ]),
    );
    const basis = inWalkOrder([...keyed.values()], seatOf);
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
      group(
        `goal:${goal.record.id}`,
        workListTitleWith(get, goal.record),
        namedIn(goal),
      ),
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
          planGroups.find(({ named }) =>
            idsOf(item).some((id) => named?.includes(id)),
          ) ?? unplanned
        );
      if (by === "kind") {
        const noun = seatOf(item).stop.noun;
        return group(`kind:${noun}`, noun);
      }
      const { heading } = seatOf(item);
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
        const { heading } = seatOf(item);
        if (heading !== previous) runs += 1;
        previous = heading;
        placeRuns.set(item.id, `place:${runs}`);
      }
    }
    // The basis establishes group order before the visible items select their seats.
    for (const item of basis) groupOf(item);
    const stops = new Map<string, { at: number; items: WorkListItem[] }>();
    basis.forEach((item, at) => {
      const key = seatOf(item).stop.key;
      const previous = stops.get(key);
      if (previous) previous.items.push(item);
      else stops.set(key, { at, items: [item] });
    });
    const shown = new Set(items.map((item) => item.id));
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

  // The walk's stops among `items`, in their order: an item's stop, once, where its
  // first item stands, with the question stops' records and their place names, so
  // that asking which holds a place costs the place's depth (`placeStop`).
  function stopsAmong(get: AtomRead, items: readonly WorkListItem[]): Stops {
    const list: PlacedStop[] = [];
    const labels: Inline[] = [];
    const listed = new Set();
    const inventory = get(workAtom);
    for (const item of items) {
      const { stop, place } = seatsWith(get)(item);
      // Two items arrived at in one place, such as a question in a thread and an update
      // to send again there, are one stop: the user standing there is on the first of
      // them, and the next press goes on past the place.
      const at =
        (stop.kind === "question" && questionPlace(stop.question, inventory).node) ||
        stop.key;
      if (listed.has(at)) continue;
      listed.add(at);
      list.push({ ...stop, place });
      labels.push(workListTitleWith(get, item.record));
    }
    const records = list.flatMap((stop) =>
      stop.kind === "question" ? [stop.question] : [],
    );
    const threads = get(threadStateAtom);
    const marks = list.map((stop, index): StopMark => {
      const thread = stop.thread && threadNamed(stop.thread, threads);
      const base = thread && isNews(thread) ? QUESTION_NEWS : QUESTION;
      const label = labels[index];
      return label ? { ...base, label } : base;
    });
    return { list, marks, records, placeNames: questionPlaceNames(records) };
  }
  // The walk's stops in Questions' order, and in page order whatever Questions' grouping,
  // which a press reads and the walk's reading follows. Each stays alive once read, so a
  // press of `q`, or a move of focus the walk hears, reads them again only once something
  // they read moves.
  const stopsAtom = Atom.make((get) =>
    stopsAmong(
      get,
      groupsOf(
        get,
        seatsWith(get),
        get(workListsAtom).questions,
        groupingWith(get),
        NO_CARDS,
      ).flatMap((group) => group.items),
    ),
  ).pipe(Atom.keepAlive);
  const pageStopsAtom = Atom.make((get) =>
    stopsAmong(get, inWalkOrder(get(workListsAtom).questions, seatsWith(get))),
  ).pipe(Atom.keepAlive);

  // The stops of a walk within `region`: every Questions stop whose item `region`
  // holds (`readWork(get, region).user`), in page order whatever Questions' grouping,
  // as the region is read on the page.
  function stopsWithin(region: Element, get: AtomRead) {
    const held = new Set(readWork(get, region).user.map((item) => item.id));
    return stopsAmong(
      get,
      inWalkOrder(
        get(workListsAtom).questions.filter((item) => held.has(item.id)),
        seatsWith(get),
      ),
    );
  }
  const stopsOf = (region: Element | null | undefined, get: AtomRead = readAtom) =>
    region ? stopsWithin(region, get) : get(stopsAtom);

  // The item the user is on, if any: the thread holding them, else the question that
  // thread asks them (`questionAsked`, records/current-target.js), else the innermost of the
  // list's questions holding their place, as `questionHolding` reads questions,
  // or the innermost widget an action was handed back on, in page order the last that holds
  // them. A thread drawn beside their place, such as the card a thread about a
  // question opens, is not one they are in, so a thread stop of its own is the next
  // one along from the question, and from the thread's target the press arrives at
  // it. `origin` names the user's place unless a walk supplies its own starting point;
  // only a current location can be on a stop, so a place they let go of or a reading in
  // the viewport starts a walk but selects no task to finish or count.
  function currentLocationStop(
    stops: Stops,
    origin: Origin | null,
    get: AtomRead = readAtom,
  ) {
    if (origin?.kind !== "current-location") return null;
    const thread = origin.thread;
    const shown = cardItem(origin, get);
    const { list } = stops;
    return (
      (thread &&
        list.find(
          (candidate) => candidate.kind === "thread" && candidate.id === thread,
        )) ||
      (shown && list.find((candidate) => candidate.key === questionStop(shown).key)) ||
      placeStop(stops, origin, get)
    );
  }

  // The item the Questions card the user is on shows, if they are on one: undefined off a
  // card, and null on a card whose item no longer waits on them, as in Done.
  function cardItem(origin: Origin, get: AtomRead) {
    const card = closestAcross(origin.node, QUESTION_CARD)?.getAttribute("data-lf-key");
    if (card == null) return undefined;
    return get(workListsAtom).questions.find((item) => item.id === card) ?? null;
  }

  // The question or subject stop the user is on, if any.
  function placeStop(
    { list, records, placeNames }: Stops,
    { node, place: here }: Origin,
    get: AtomRead,
  ) {
    const item =
      questionAsked(get, node) ??
      questionHolding(
        { all: records, placeNames, contexts: readWork(get).contexts },
        placeOf(get, here),
      );
    if (item)
      return (
        list.find((stop) => stop.kind === "question" && stop.id === item.id) ?? null
      );
    return (
      list.findLast((stop) => {
        if (stop.kind !== "subject") return false;
        const at = placeElement(get, placeKey(stop));
        return at && under(here, at);
      }) ?? null
    );
  }

  // The stop `dir` steps to: off the one
  // the user is on, else from their place by the page walks' rule (`stepFrom`,
  // records/current-target.js). Within a region, a place outside it enters at the end the step
  // faces. `enter` starts inside a selected tab's panel; `at` starts at a visible question
  // without stepping off it.
  function step(
    stops: Stops,
    dir: Step,
    region: Element | null,
    origin: Origin,
    stopKey: string | null = null,
  ) {
    const { list } = stops;
    // The stop after `stop` in the step's direction, coming round at the ends. With no
    // `stop`, the step lands on the end it faces.
    const off = (stop: PlacedStop | null) =>
      list[ListNavigation.step(stop ? list.indexOf(stop) : -1, list.length - 1, dir)];
    if (stopKey) {
      const pinned = list.find((candidate) => candidate.key === stopKey) ?? null;
      if (pinned) return { current: pinned, next: off(pinned) };
    }
    // Outside the region nothing the user is on is one of its stops, even where the
    // press sits inside the group around a question.
    if (region && !under(origin.place, region))
      return { current: null, next: off(null) };
    const current = currentLocationStop(stops, origin);
    if (current) return { current, next: off(current) };
    const question = origin.kind === "at" ? origin.question : null;
    const at =
      (question &&
        list.find((stop) => stop.kind === "question" && stop.id === question)) ||
      (origin.thread &&
        list.find((stop) => stop.kind === "thread" && stop.id === origin.thread)) ||
      null;
    return {
      current: null,
      next: stepFrom(list, origin, dir, (stop) => stop.place, at),
    };
  }

  // What no owner arrives at, such as a page widget action handed back to the user,
  // travel arrives at where its subject stands.
  function arriveAtElement(find: () => Element | null) {
    const intent = retainUserIntent({ available: () => Boolean(find()) });
    const where = find();
    if (!where) return Promise.resolve(false);
    const departure = prepareNavigationStep();
    departure.plan(where);
    return arrive(
      () => {
        const at = find();
        return (
          at && {
            where: at,
            focus: at,
            scroll: [{ at, when: () => !alreadyShown(at, { block: "center" }) }],
          }
        );
      },
      { intent, departure },
    );
  }

  // An answered question is arrived at the same way, which is how Questions' Done
  // rows return the user to one to review or revise it.
  function arriveAt(stop: Stop) {
    if (stop.kind === "question") {
      const record = readWork(readAtom).byId.get(stop.id);
      return record ? arriveAtRecord(record) : Promise.resolve(false);
    }
    if (stop.kind === "thread") return arriveAtThread(stop.id, stop.message);
    return arriveAtElement(() => placeElement(readAtom, placeKey(stop)));
  }

  // Where the walk stands in Questions. The item the user stands on is in front of them
  // and shows what it is, so the position names no kind but a question's.
  function position(region: Element | null, get: AtomRead): WalkPosition | null {
    const stops = stopsOf(region, get);
    if (!stops.list.length) return null;
    const origin = currentLocationOrigin(get);
    const current = currentLocationStop(stops, origin, get);
    const onQuestion =
      Boolean(origin && questionIn(get, origin.node)) &&
      (!region || Boolean(origin?.place && under(origin.place, region)));
    if (!current && !onQuestion && !walkCursorHolds("work-list", get)) return null;
    const index = current
      ? stops.list.findIndex((stop) => stop.key === current.key)
      : -1;
    return {
      target: current?.key ?? null,
      position: index + 1,
      total: stops.list.length,
      noun: NOUN,
      qualifier: qualifier(region, stops.list, get),
      marks: stops.marks,
      destination: (i) => `${region ? regionId(region) : 0}:${stops.list[i]!.key}`,
    };
  }
  // "Here" says the walk counts only the region's stops; a region holding every stop
  // Questions lists counts Questions', which the words say plainly.
  const qualifier = (
    region: Element | null,
    list: readonly QuestionStop[],
    get: AtomRead = readAtom,
  ) => (region && list.length < stopsOf(null, get).list.length ? WITHIN : "");

  // Resolves whether it arrived.
  function walk(
    dir: Step,
    region: Element | null = null,
    explicitOrigin?: Origin,
    explicitStopKey: string | null = null,
    targetIndex?: number,
  ): Promise<boolean> {
    const stops = stopsOf(region);
    const { list } = stops;
    if (!list.length) return Promise.resolve(false);
    const target = targetIndex !== undefined ? list[targetIndex] : undefined;
    if (targetIndex !== undefined && !target) return Promise.resolve(false);
    return stepWalk({
      walk: "work-list",
      keys: region === null ? QUESTION_WALK_KEYS : [],
      dir,
      ...(target !== undefined ? { target } : {}),
      stops: list,
      identity: (stop) => stop.key,
      ...(explicitOrigin ? { origin: explicitOrigin } : {}),
      // Standing in a stop is not being where its arrival puts the user, as on a
      // question's Done, or in the panel holding the stop's place, so even the only
      // stop is arrived at again rather than stayed on.
      resolveSettled: (origin) => ({
        ...step(stops, dir, region, origin, explicitStopKey),
        stay: false,
      }),
      arrive: arriveAt,
      position: {
        noun: NOUN,
        read: (get) => position(region, get),
        qualifier: qualifier(region, list),
        press: region === null ? NEXT_QUESTION : null,
        jump: (index) => walk(1, region, undefined, null, index),
      },
    });
  }

  // A question row arrives where the walk would, whichever list its question is on.
  function arriveAtItem(item: WorkListItem) {
    const stop = stopOf(item);
    return stop.kind === "question" && stop.question.next_actor === "user"
      ? goToQuestion(stop.question)
      : arriveAt(stop);
  }

  // A press naming one question outright, as Show, a Page Map row or
  // `Navigate` does, arrives where the walk would and says where the
  // question stands in Questions as `q` landing there would, so every route counts the one
  // list. It says so only where the stop the user then stands on is the question's
  // own: one Questions doesn't hold, answered or left with the agent, can stand inside a
  // stop that waits, as a question inside a proposal does, and has no position of its
  // own there. A finished one says how it ended.
  function goToQuestion(record: Question, from: Element | null = null) {
    const key = `question:${record.id}`;
    const ready = arriveAtRecord(record, from).then((arrived) => {
      if (!arrived) return false;
      // Begin the walk only where the user landed on this question's own waiting stop,
      // and clear any prior walk otherwise so a position another stop declared ends here.
      const landedOnOwn = position(null, readAtom)?.target === key;
      const said =
        (landedOnOwn
          ? beginWalk("work-list", (get) => position(null, get), {
              press: NEXT_QUESTION,
              jump: (index) => walk(1, null, undefined, null, index),
            })
          : (retireWalk(), null)) ??
        (record.state !== "ended" ? null : questionEnding(record));
      if (said) getService(Notifications).announce(said);
      return true;
    });
    void ready.catch(() => {});
    return ready;
  }
  // Whether the walk takes the user somewhere for an item that its card does not already
  // offer: its place on the page, or a widget in a thread the page draws no passage for,
  // which the panel opens with the user on the widget. A question can also arrive at
  // its exact message, including in an unanchored thread.
  const arrivesAtWith = (get: AtomRead, item: WorkListItem) => {
    const stop = stopOf(item);
    return (
      Boolean(seatsWith(get)(item).place) ||
      (stop.kind === "thread" && Boolean(stop.message)) ||
      (stop.kind === "question" && stop.thread !== null)
    );
  };

  // The stop (and page place) the user last went to, for a walk within a region pressed
  // from outside it. Sequential navigation passes over what it crosses, so it keeps the
  // stop across Tab to a tally's Next question button (for anchored threads and resends as
  // well as widget questions).
  let wentTo: { key: string | null; place: Element | null } | null = null;
  const followLocation = () =>
    onCurrentLocation((node, cause) => {
      if (cause === "step" || !node) return;
      const place = placeOf(readAtom, node);
      const stop = currentLocationStop(
        readAtom(pageStopsAtom),
        locationAt(node, place),
      );
      if (stop) {
        wentTo = { key: stop.key, place: stop.place };
        return;
      }
      if (wentTo?.key && place && place === wentTo.place) return;
      const inventory = readWork(readAtom);
      const held = place && questionHolding(inventory, place);
      wentTo = held
        ? {
            key: null,
            place: questionPlace(held, inventory, closestAcross(place, MESSAGE_BODY))
              .source,
          }
        : null;
    });

  // The walk within a region that a widget's `Navigate` steps.
  function nextWithin({ within }: { within: Element }) {
    const here = walkOrigin();
    if (
      (here.kind === "current-location" || here.kind === "enter") &&
      under(here.place, within)
    )
      return walk(1, within, here);
    const last = wentTo;
    if (last) {
      const { list } = stopsWithin(within, readAtom);
      const kept = last.key ? list.find((stop) => stop.key === last.key) : null;
      if (kept) {
        const at = kept.place && under(kept.place, within) ? kept.place : within;
        return walk(1, within, locationAt(at), kept.key);
      }
      if (last.place?.isConnected && under(last.place, within))
        return walk(1, within, locationAt(last.place));
    }
    if (here.kind === "at" && under(here.place, within)) return walk(1, within, here);
    // What the user sees of the region, where they are without being on any of its
    // questions, so one on screen ahead of what they read there, else the one
    // holding it or the next waiting one, is the next.
    const reading = readingBlock(readingRegionFor(within) ?? null, within);
    return walk(
      1,
      within,
      reading ? { node: reading, place: reading, kind: "view" } : here,
    );
  }

  // Questions' list as the panel draws it: its groups, the grouping they stand in and the
  // user's choice of it, the heading each item's row names as its place, whether the
  // walk takes the user somewhere for an item (`arrivesAtWith`), and whether one of its
  // items is arrived at on `node`, as a walk standing there would be on it
  // (`currentLocationStop`), so Questions' card shows what travel took the user to; and
  // whether a press of the walk takes the user on (`leads`): to the item waiting where
  // they are on none, else to another, since on the only one it brings them back to it.
  // It counts what waits, so two items in one place, one stop, count as two.
  const questions = Object.freeze({
    groupsWith: questionGroupsWith,
    groupingWith,
    placeWith,
    arrivesAtWith,
    lists: (node: Element | null) =>
      Boolean(node && currentLocationStop(readAtom(stopsAtom), locationAt(node))),
    leads: (get: AtomRead) => {
      const waiting = get(questionsCountAtom);
      if (waiting !== 1) return waiting > 1;
      return !currentLocationStop(get(stopsAtom), currentLocationOrigin(get), get);
    },
  });

  // The stop the user last went to, followed for as long as the document's root stands.
  const layer = Layer.effectDiscard(registered(followLocation));

  return { arriveAtItem, goToQuestion, questions, nextWithin, walk, layer };
}
