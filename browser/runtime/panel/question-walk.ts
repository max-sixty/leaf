/* The question walk, `q` and Shift+`q`: everything waiting on the user, in the order the
   panel's Questions lists it (question-groups.ts). What waits is the server's reading
   (`work_lists.questions`), less a thread the page draws resolved before the server has
   the resolve, so the user's next step goes on to the next question at once. The walk
   decides none of the rest, and stops once at each place a question is arrived at,
   however many items share it. A question the user finished keeps its seat in that
   order, which the walk passes over and goes on from, so an answer is followed by the
   question after it even where neither has a place on the page.

   Each stop is arrived at by its item's owner: a widget's question by the question view,
   a thread by the opening `t` uses, and an action handed back, which has none, by travel.

   A walk can also keep to one region of the page, as a tally's Next question does
   (`nextWithin`). Pressed from outside the region, it goes on from the question the user
   last stood on there, else from what they see of the region.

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
import { QUESTION_CARD } from "../records/questions/view-elements.js";
import type { createQuestionView } from "../records/questions/view.js";
import type { OpenThread } from "../records/thread/destination.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import type { StopMark } from "../records/walk-pips.js";
import { retireWalk } from "../records/walk-position.js";
import {
  locationAt,
  walkOrigin,
  walkPlace,
  type Stop,
  type Walk,
  type WalkOrigin,
  Walks,
} from "../records/walks.js";
import { questionPlace, readWork, workAtom } from "../records/work/place.js";
import { isNews } from "../state/thread/model.js";
import {
  workListsAtom,
  type CurrentWorkListItem as WorkListItem,
} from "../state/work-list-api.js";
import { questionPlaceNames, type Question } from "../state/work/source.js";
import type { NotificationsService } from "../transport/notifications.js";
import {
  groupingWith,
  heldQuestions,
  inWalkOrder,
  questionGroupsWith,
  questionStop,
  seatOf,
  stopElement,
  type QuestionStop,
} from "./question-groups.js";
import { workListTitleWith } from "./work-list-title.js";

type PlacedStop = QuestionStop & Stop & { waits: boolean };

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

// The seats of `items`, one for each place, a stop where any of them waits on the user,
// with what finds the question a place is in without asking of every seat.
function stopsAmong(get: AtomRead, items: readonly WorkListItem[]) {
  const inventory = get(workAtom);
  const threads = get(threadStateAtom);
  const waiting = new Set(get(workListsAtom).questions.map(({ id }) => id));
  const list = new Map<Element | string, PlacedStop>();
  for (const item of items) {
    const { stop, place } = seatOf(get, item);
    const at =
      (stop.kind === "question" && questionPlace(stop.question, inventory).node) ||
      stop.key;
    let waits = waiting.has(item.id);
    if (list.has(at) && (!waits || list.get(at)!.waits)) continue;
    const thread = stop.thread && threadNamed(stop.thread, threads);
    // Resolved here, and the list hasn't heard. What the list holds of a thread whose
    // resolve the log has, such as a reply that failed since, still waits on the user.
    if (thread && thread.resolved && thread.resolved.seq === undefined) waits = false;
    list.set(at, {
      ...stop,
      place,
      waits,
      mark: thread && isNews(thread) ? QUESTION_NEWS : QUESTION,
      name: (read) => workListTitleWith(read, item.record),
    });
  }
  const seats = [...list.values()];
  const records = seats.flatMap((stop) =>
    stop.kind === "question" ? [stop.question] : [],
  );
  return { seats, records, placeNames: questionPlaceNames(records) };
}
type Among = ReturnType<typeof stopsAmong>;

// The seat `at` is on: the question drawn around the user in a thread's view; else the
// thread; else the item their Questions card shows; else the question a thread asks
// them, or the innermost holding their place; else the innermost widget an action was
// handed back on.
function seatAt(
  { seats, records, placeNames }: Among,
  get: AtomRead,
  at: WalkOrigin | null,
) {
  if (at?.kind !== "current-location") return null;
  const card = closestAcross(at.node, QUESTION_CARD)?.getAttribute("data-lf-key");
  const { questions, done } = get(workListsAtom);
  const shown = card && [...questions, ...done].find(({ id }) => id === card);
  const candidates = { all: records, placeNames, contexts: readWork(get).contexts };
  const drawn = at.thread ? questionHolding(candidates, at.node) : null;
  const seat =
    (drawn && drawn.thread === at.thread && seats.find(({ id }) => id === drawn.id)) ||
    (at.thread &&
      seats.find(
        ({ kind, id, waits }) => waits && kind === "thread" && id === at.thread,
      )) ||
    (shown && seats.find(({ key }) => key === questionStop(shown).key));
  if (seat) return seat.key;
  const question =
    questionAsked(get, at.node) ?? questionHolding(candidates, placeOf(get, at.place));
  const placed = question
    ? seats.find(({ kind, id }) => kind === "question" && id === question.id)
    : seats.findLast((one) => {
        const element = one.kind === "subject" && stopElement(get, one);
        return element && under(at.place, element);
      });
  return placed?.key ?? null;
}

type StandingWalk = Omit<Walk<PlacedStop>, "arrive" | "landed">;
const walkOver = (
  amongAtom: Atom.Atom<Among>,
  {
    keys,
    press,
    region = null,
  }: Pick<StandingWalk, "keys" | "press"> & { region?: Element | null },
): StandingWalk => {
  const seats = Atom.make((get) => get(amongAtom).seats);
  const stops = Atom.make((get) => get(seats).filter(({ waits }) => waits));
  return {
    id: "work-list",
    keys,
    press,
    stops,
    seats,
    names: (get) => ({
      noun: "Question",
      // A region holding every stop counts Questions' own list.
      qualifier:
        region && get(stops).length < get(QUESTION_WALK.stops).length ? "here" : "",
    }),
    on: (get, at) => seatAt(get(amongAtom), get, at),
    // The question let go of, ahead of the thread it stands in.
    near(at) {
      const stopFor = (kind: PlacedStop["kind"], id: string | null | undefined) =>
        readAtom(seats).find((stop) => stop.kind === kind && stop.id === id);
      return (
        (stopFor("question", at.question) ?? stopFor("thread", at.thread))?.key ?? null
      );
    },
    // At a question that waits on the agent, or in a thread about one, so a reply given
    // there leaves the walk standing.
    stands: (get, at) =>
      Boolean(at && (questionAsked(get, at.node) ?? questionAt(get, at.node))) &&
      (!region || Boolean(at?.place && under(at.place, region))),
  };
};

/** The walk but for its arrival, which readers of where it stands need not have. */
export const QUESTION_WALK = walkOver(
  Atom.make((get) =>
    stopsAmong(
      get,
      questionGroupsWith(get, heldQuestions(get), groupingWith(get)).flatMap(
        ({ items }) => items,
      ),
    ),
  ).pipe(Atom.keepAlive),
  { keys: ["q", "Shift+q"], press: NEXT_QUESTION },
);
// The walk within one region: every seat whose item the region holds, in page order.
const walkWithin = (region: Element) =>
  walkOver(
    Atom.make((get) => {
      const held = new Set(readWork(get, region).user.map(({ id }) => id));
      const items = heldQuestions(get).filter((item) => {
        const { place } = seatOf(get, item);
        return held.has(item.id) || (place && under(place, region));
      });
      return stopsAmong(get, inWalkOrder(get, items));
    }),
    { keys: [], press: null, region },
  );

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

  // The question the user last went to, which a tally's step goes on from, or null once
  // they went anywhere else. Tab passes over what it crosses, so it changes neither.
  let last: { key: string | null; place: WeakRef<Element> | null } | null = null;
  yield* registered(() =>
    onCurrentLocation((node, cause) => {
      if (cause === "step" || !node) return;
      const place = walkPlace(readAtom, node);
      const key = QUESTION_WALK.on(readAtom, locationAt(node, place));
      // A thread's card can hand the user back to its passage, which is on no stop.
      if (!key && place && last?.place?.deref() === place) return;
      last =
        key || questionAt(readAtom, node)
          ? { key, place: place && new WeakRef(place) }
          : null;
    }),
  );
  const arriving = (walk: StandingWalk): Walk<PlacedStop> => ({
    ...walk,
    arrive: (stop) => Effect.promise(() => arriveAt(stop)),
  });
  const walk = arriving(QUESTION_WALK);
  const within = weakFamily((region: Element) => arriving(walkWithin(region)));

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
    const key = last?.key;
    if (key && readAtom(inRegion.seats!).some((seat) => seat.key === key))
      return step({ stop: key });
    // One that waits on the agent has no seat.
    const place = last?.place?.deref();
    if (place?.isConnected && under(place, region)) return step(locationAt(place));
    const reading = readingBlock(readingRegionFor(region) ?? null, region);
    return step(reading ? { node: reading, place: reading, kind: "view" } : here);
  }

  return { walk, arriveAtItem, goToQuestion, nextWithin };
});
