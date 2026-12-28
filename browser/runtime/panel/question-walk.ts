/* The question walk, `q` and Shift+`q`. Every question on the page has a seat, whoever it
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
import { Atom, Effect } from "/vendor/effect-ui.js";
import { readAtom, weakFamily, type AtomRead } from "../base/state-atom.js";
import type { Arrive } from "../dom/arrival-plan.js";
import { onCurrentLocation } from "../dom/focus.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { registered } from "../lib/effect-helpers.js";
import { closestAcross, under } from "../lib/shadow-tree.js";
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
import type { createQuestionView } from "../records/questions/view.js";
import type { OpenThread } from "../records/thread/destination.js";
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
import type { Question } from "../state/work/source.js";
import type { NotificationsService } from "../transport/notifications.js";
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
// question a thread asks them, or the innermost holding their place; else the innermost
// widget an action was handed back on.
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
    asking((questionAsked(get, at.node) ?? questionAt(get, at.place))?.id) ||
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
    id: "work-list",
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

export const createQuestionWalk = Effect.fnUntraced(function* ({
  notifications,
  arriveAtRecord,
  openPageThread,
  arrive,
}: {
  notifications: NotificationsService;
  arriveAtRecord: ReturnType<typeof createQuestionView>["arriveAtRecord"];
  openPageThread: OpenThread;
  arrive: Arrive;
}) {
  const walks = yield* Walks;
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
  async function arriveAt(stop: QuestionStop) {
    if (stop.kind === "question") {
      const record = readWork(readAtom).byId.get(stop.id);
      return Boolean(record && (await arriveAtRecord(record)));
    }
    if (stop.kind === "subject")
      return arriveAtElement(() => stopElement(readAtom, stop));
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
  const walk = arriving(QUESTION_WALK);
  const within = weakFamily((region: Element) => arriving(walkOver(region)));

  /** Goes to a question named outright, as Show, a Page Map row or `Navigate` does, and
   *  says where it stands in the walk only where the user is then on its own stop: one
   *  Questions doesn't hold can stand inside a stop that waits. */
  function goToQuestion(record: Question, from: Element | null = null) {
    const ready = arriveAtRecord(record, from).then((arrived) => {
      if (arrived && !walks.join(walk, `question:${record.id}`)) {
        retireWalk();
        if (record.state === "ended") notifications.announce(questionEnding(record));
      }
      return Boolean(arrived);
    });
    void ready.catch(() => {});
    return ready;
  }
  function arriveAtItem(item: WorkListItem) {
    const stop = questionStop(item);
    return stop.kind === "question" && stop.question.next_actor === "user"
      ? goToQuestion(stop.question)
      : arriveAt(stop);
  }

  /** Steps to the next question waiting on the user inside `region`. */
  function nextWithin(region: Element) {
    const inRegion = within(region);
    const step = (from: WalkOrigin | { stop: string }) => walks.step(inRegion, 1, from);
    const here = walkOrigin();
    const on = here.kind === "current-location" || here.kind === "enter";
    if (on && under(here.place, region)) return step(here);
    if (last && readAtom(inRegion.seats!).some(({ key }) => key === last))
      return step({ stop: last });
    const reading = readingBlock(readingRegionFor(region) ?? null, region);
    return step(reading ? { node: reading, place: reading, kind: "view" } : here);
  }

  return { walk, arriveAtItem, goToQuestion, nextWithin };
});
