/* Going to a question or a task, and the question walk, `q` and Shift+`q`.

   `PageNavigation.goTo` takes a record's id from a widget's `Navigate`, a card of
   Questions or Tasks, or the Page Map. `stopOf` (question-groups.ts) alone decides where
   a record is arrived at, for it and for the walk.

   Every question on the page has a seat, whoever it
   waits on, in the order the panel's Questions lists them (question-groups.ts), one for
   each place a question is arrived at. `q` goes to the next seat waiting on the user
   after the one they are at or last let go of; only from a place at no question does it
   take the nearest. What waits is the server's reading, less a thread the page draws
   resolved before the server has the resolve.

   Each stop is arrived at by its item's owner: a widget's question by the question view,
   a thread by the opening `t` uses, and an action handed back, which has none, by travel.

   A walk can also keep to one region of the page, as a tally's Next question does
   (`nextWithin`). Pressed from outside the region, it goes on from the seat the user last
   went to there, else from what they see of the region.

   Experimental: change this freely. */
import { Atom, Effect, Layer } from "/vendor/effect-ui.js";
import { readAtom, weakFamily, type AtomRead } from "../base/state-atom.js";
import { onCurrentLocation } from "../dom/focus.js";
import { AnchorTravel } from "../features/anchor-travel.js";
import { createQuestionArrival } from "../features/question-view.js";
import { PageNavigation } from "../host/app-services.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { registered } from "../lib/effect-helpers.js";
import { closestAcross, under } from "../lib/shadow-tree.js";
import { drawnWidget } from "../readings/references.js";
import { alreadyShown } from "../readings/landing-scroll.js";
import { readingBlock } from "../readings/reading-place.js";
import { readingRegionFor } from "../readings/reading-regions.js";
import {
  placeOf,
  questionAsked,
  questionAt,
  questionHolding,
} from "../records/current-target.js";
import { prepareNavigationStep } from "../records/history.js";
import { questionEnding } from "../records/questions/answer.js";
import { answeredInWords } from "../records/questions/model.js";
import { QUESTION_CARD } from "../records/questions/view-elements.js";
import { showHeld } from "../records/thread/held-news.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import type { StopMark } from "../records/walk-pips.js";
import { retireWalk } from "../records/walk-position.js";
import {
  locationAt,
  walkOrigin,
  type Stop,
  type Walk,
  type WalkOrigin,
  Walks,
} from "../records/walks.js";
import { questionPlace, readWork, workAtom } from "../records/work/place.js";
import { isNews } from "../lib/thread-readings.js";
import type { CurrentWorkListItem as WorkListItem } from "../state/work-list-api.js";
import type { WidgetIdentity } from "../state/widget-output.js";
import { Notifications } from "../transport/notifications.js";
import {
  groupingWith,
  heldQuestions,
  questionGroupsWith,
  questionStop,
  seatOf,
  stopElement,
  type QuestionStop,
} from "./question-groups.js";
import { workListTitleWith } from "./work-list-title.js";

type PlacedStop = QuestionStop &
  Stop & { record: WorkListItem["record"]; waits: boolean; holds: readonly string[] };

const QUESTION: StopMark = Object.freeze({
  mark: "user",
  unread: false,
  working: false,
});
const QUESTION_NEWS: StopMark = Object.freeze({ ...QUESTION, unread: true });

export const NEXT_QUESTION = Object.freeze({
  action: "next-question",
  command: "question.next",
  tone: "user" as const,
});

// The seats, each a stop where any item arrived at there (`holds`) waits on the user. An
// action handed back on a question's own widget is arrived at where the question is.
const seatsAtom = Atom.make((get): readonly PlacedStop[] => {
  const inventory = get(workAtom);
  const threads = get(threadStateAtom);
  const items = heldQuestions(get);
  // An open question's row carries those asked in words about it (`also`), and its seat
  // still does after, so answering it takes it out of no goal.
  const asked = Map.groupBy(
    items.filter(({ record }) => answeredInWords(record)),
    (item) => questionAt(get, seatOf(get, item).place)?.id,
  );
  const carrying = new Map(
    items
      .filter(({ record }) => record.next_actor !== "user")
      .map(({ id }) => [id, (asked.get(id) ?? []).map((item) => item.id)]),
  );
  const groups = questionGroupsWith(get, items, groupingWith(get), carrying);
  const seats = new Map<Element | string, PlacedStop>();
  for (const item of groups.flatMap(({ items }) => items)) {
    const { stop, place } = seatOf(get, item);
    const asks =
      stop.kind === "question"
        ? stop.question
        : stop.kind === "subject"
          ? questionAt(get, place)
          : null;
    const { source, node } = questionPlace(asks, inventory);
    const at = ((stop.kind === "question" || source === place) && node) || stop.key;
    const thread = stop.thread && threadNamed(stop.thread, threads);
    // Resolved here, and the list hasn't heard. What the list holds of a thread whose
    // resolve the log has, such as a reply that failed since, still waits on the user.
    const resolved = thread && thread.resolved && thread.resolved.seq === undefined;
    const waits = item.record.next_actor === "user" && !resolved;
    const before = seats.get(at);
    const holds = [...(before?.holds ?? []), item.id];
    if (before && (!waits || before.waits)) {
      seats.set(at, { ...before, holds });
      continue;
    }
    seats.set(at, {
      ...stop,
      holds,
      record: item.record,
      place,
      waits,
      mark: thread && isNews(thread) ? QUESTION_NEWS : QUESTION,
      name: (read) => workListTitleWith(read, item.record),
    });
  }
  return [...seats.values()];
}).pipe(Atom.keepAlive);

// The seat `at` is on, or was let go of at: the question drawn around the user in a
// thread's view; else the thread; else the item their Questions card shows; else the
// question the thread asks them, or has asked them, answered or not; else the innermost
// holding their place; else the innermost widget an action was handed back on.
function seatAt(get: AtomRead, at: WalkOrigin | null) {
  if (at?.kind !== "current-location" && at?.kind !== "at") return null;
  const seats = get(seatsAtom);
  const asking = (id: string | null | undefined) =>
    id && seats.find(({ holds }) => holds.includes(id));
  const drawn = at.thread ? questionHolding(readWork(get), at.node) : null;
  const seat =
    asking(at.question ?? (drawn?.thread === at.thread ? drawn?.id : null)) ||
    seats.find(({ kind, id }) => kind === "thread" && id === at.thread) ||
    asking(closestAcross(at.node, QUESTION_CARD)?.getAttribute("data-lf-key")) ||
    asking(questionAsked(get, at.node)?.id) ||
    (at.thread && seats.findLast(({ thread }) => thread === at.thread)) ||
    asking(questionAt(get, at.place)?.id) ||
    seats.findLast((one) => {
      const element = one.kind === "subject" && stopElement(get, one);
      return element && under(at.place, element);
    });
  return seat ? seat.key : null;
}

type StandingWalk = Omit<Walk<PlacedStop>, "arrive" | "landed">;
// The walk, or as much of it as `region` holds.
const walkOver = (region: Element | null): StandingWalk => {
  const seats = Atom.make((get) => {
    const all = get(seatsAtom);
    if (!region) return all;
    const work = readWork(get, region);
    const held = new Set([...work.all, ...work.user].map(({ id }) => id));
    return all.filter(
      ({ record, place }) => held.has(record.id) || (place && under(place, region)),
    );
  });
  const stops = Atom.make((get) => get(seats).filter(({ waits }) => waits));
  return {
    id: "question",
    keys: region ? [] : ["q", "Shift+q"],
    press: region ? null : NEXT_QUESTION,
    stops,
    seats,
    names: (get) => ({
      noun: "Question",
      // A region holding every stop counts Questions' own list.
      qualifier:
        region && get(stops).length < get(QUESTION_WALK.stops).length ? "here" : "",
    }),
    on(get, at) {
      const key = seatAt(get, at);
      return get(seats).some((seat) => seat.key === key) ? key : null;
    },
  };
};

/** The walk but for its arrival, which readers of where it stands need not have. */
export const QUESTION_WALK = walkOver(null);

/** Whether an item waiting in Questions is arrived at on `node`. */
export function questionsList(node: Element | null, get: AtomRead = readAtom) {
  const on = node && QUESTION_WALK.on(get, locationAt(node));
  return get(QUESTION_WALK.stops).some(({ key }) => key === on);
}

export const pageNavigationLayer = Layer.effect(
  PageNavigation,
  Effect.gen(function* () {
    const walks = yield* Walks;
    const notifications = yield* Notifications;
    const travel = yield* AnchorTravel;
    const { arrive, openPageThread } = travel;
    const arriveAtRecord = createQuestionArrival(travel);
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
    // An answered question is arrived at the same way, to review or revise it.
    async function arriveAt(stop: QuestionStop, from: Element | null = null) {
      if (stop.kind === "question")
        return Boolean(await arriveAtRecord(stop.question, from));
      if (stop.kind === "subject")
        return arriveAtElement(() => stopElement(readAtom, stop));
      if (stop.message) showHeld(stop.id);
      const part = stop.message ? "message" : "thread";
      const focus = stop.message ? "visible" : true;
      return Boolean(await openPageThread(stop.message ?? stop.id, { part, focus }));
    }

    // The seat the user last went to, which a tally's step goes on from, or null once
    // they went anywhere else. Tab passes over what it crosses, so it changes neither.
    let last: string | null = null;
    yield* registered(() =>
      onCurrentLocation((node, cause) => {
        if (cause !== "step" && node)
          last = QUESTION_WALK.on(readAtom, locationAt(node, placeOf(readAtom, node)));
      }),
    );
    const arriving = (walk: StandingWalk): Walk<PlacedStop> => ({
      ...walk,
      arrive: (stop) => Effect.promise(() => arriveAt(stop)),
    });
    const questions = arriving(QUESTION_WALK);
    const within = weakFamily((region: Element) => arriving(walkOver(region)));

    // A question that waits says where it stands in the walk only where the user is then
    // on its own stop: one Questions doesn't hold can stand inside a stop that waits. One
    // that doesn't wait is on no stop: going there from Questions leaves the walk
    // standing, while a widget that goes there ends it and says how the question ended.
    async function goTo(id: string, from?: WidgetIdentity) {
      const record = readWork(readAtom).byId.get(id);
      if (!record) return false;
      const stop = questionStop(record);
      const arrived = await arriveAt(stop, from && drawnWidget(from));
      if (
        arrived &&
        !walks.join(questions, stop.key) &&
        stop.kind === "question" &&
        (from || record.next_actor === "user")
      ) {
        retireWalk();
        if (record.state === "ended")
          notifications.announce(questionEnding(stop.question));
      }
      return arrived;
    }

    /** Steps to the next question waiting on the user inside `region`. */
    function nextWithin(region: Element) {
      const inRegion = within(region);
      const step = (from: WalkOrigin | { stop: string }) =>
        walks.step(inRegion, 1, from);
      const here = walkOrigin();
      const on = here.kind === "current-location" || here.kind === "enter";
      if (on && under(here.place, region)) return step(here);
      if (last && readAtom(inRegion.seats!).some(({ key }) => key === last))
        return step({ stop: last });
      const reading = readingBlock(readingRegionFor(region) ?? null, region);
      return step(reading ? { node: reading, place: reading, kind: "view" } : here);
    }

    return PageNavigation.of({
      navigateToDatum: travel.navigateToDatum,
      restoreSelection: travel.restoreSelection,
      goTo,
      nextWithin,
      questions,
    });
  }),
);
