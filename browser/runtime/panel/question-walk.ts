/* The question walk, `q` and Shift+`q`: everything waiting on the user, in the order the
   panel's Questions lists it (question-groups.ts). What waits is the server's reading
   (`work_lists.questions`); the walk decides none of it, and stops once at each place a
   question is arrived at, however many items share it.

   Each stop is arrived at by its item's owner: a widget's question by the question view,
   a thread by the opening `t` uses, and an action handed back, which has none, by travel.

   A walk can also keep to one region of the page, as a tally's Next question does
   (`nextWithin`). Pressed from outside the region, it goes on from the question the user
   last stood on there, else from what they see of the region.

   Experimental: change this freely. */
import { Atom, Effect } from "/vendor/effect-ui.js";
import { readAtom, weakFamily, type AtomRead } from "../base/state-atom.js";
import type { Arrive } from "../dom/arrival-plan.js";
import { MODIFIER_KEYS } from "../dom/control-selectors.js";
import { focused, onCurrentLocation } from "../dom/focus.js";
import { seenAtRest } from "../dom/geometry.js";
import { pressing } from "../dom/press.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { onUserInput } from "../dom/user-inputs.js";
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
  questionIn,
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
  currentLocationOrigin,
  locationAt,
  walkOrigin,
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
  inWalkOrder,
  questionGroupsWith,
  questionStop,
  seatOf,
  stopElement,
  type QuestionStop,
} from "./question-groups.js";
import { workListTitleWith } from "./work-list-title.js";

type PlacedStop = QuestionStop & Stop;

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

// The stops among `items`, one for each place, with what finds the question a place is
// in without asking of every stop.
function stopsAmong(get: AtomRead, items: readonly WorkListItem[]) {
  const inventory = get(workAtom);
  const threads = get(threadStateAtom);
  const list = new Map<Element | string, PlacedStop>();
  for (const item of items) {
    const { stop, place } = seatOf(get, item);
    const at =
      (stop.kind === "question" && questionPlace(stop.question, inventory).node) ||
      stop.key;
    if (list.has(at)) continue;
    const thread = stop.thread && threadNamed(stop.thread, threads);
    list.set(at, {
      ...stop,
      place,
      mark: thread && isNews(thread) ? QUESTION_NEWS : QUESTION,
      name: (read) => workListTitleWith(read, item.record),
    });
  }
  const stops = [...list.values()];
  const records = stops.flatMap((stop) =>
    stop.kind === "question" ? [stop.question] : [],
  );
  return { stops, records, placeNames: questionPlaceNames(records) };
}
type Among = ReturnType<typeof stopsAmong>;

// The stop `at` is on: the question drawn around the user in a thread's view; else the
// thread; else the item their Questions card shows; else the question a thread asks
// them, or the innermost holding their place; else the innermost widget an action was
// handed back on.
function stopAt(
  { stops, records, placeNames }: Among,
  get: AtomRead,
  at: WalkOrigin | null,
) {
  if (at?.kind !== "current-location") return null;
  const card = closestAcross(at.node, QUESTION_CARD)?.getAttribute("data-lf-key");
  const shown = card && get(workListsAtom).questions.find(({ id }) => id === card);
  const candidates = { all: records, placeNames, contexts: readWork(get).contexts };
  const drawn = at.thread ? questionHolding(candidates, at.node) : null;
  const stop =
    (drawn && drawn.thread === at.thread && stops.find(({ id }) => id === drawn.id)) ||
    (at.thread &&
      stops.find(({ kind, id }) => kind === "thread" && id === at.thread)) ||
    (shown && stops.find(({ key }) => key === questionStop(shown).key));
  if (stop) return stop.key;
  const question =
    questionAsked(get, at.node) ?? questionHolding(candidates, placeOf(get, at.place));
  const placed = question
    ? stops.find(({ kind, id }) => kind === "question" && id === question.id)
    : stops.findLast((one) => {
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
  const stops = Atom.make((get) => get(amongAtom).stops);
  return {
    id: "work-list",
    keys,
    press,
    stops,
    names: (get) => ({
      noun: "Question",
      // A region holding every stop counts Questions' own list.
      qualifier:
        region && get(stops).length < get(QUESTION_WALK.stops).length ? "here" : "",
    }),
    on: (get, at) => stopAt(get(amongAtom), get, at),
    // The question let go of, ahead of the thread it stands in.
    near(at) {
      const stopFor = (kind: PlacedStop["kind"], id: string | null | undefined) =>
        readAtom(stops).find((stop) => stop.kind === kind && stop.id === id);
      return (
        (stopFor("question", at.question) ?? stopFor("thread", at.thread))?.key ?? null
      );
    },
    stands: (get, at) =>
      Boolean(at && questionIn(get, at.node)) &&
      (!region || Boolean(at?.place && under(at.place, region))),
  };
};

/** The walk but for its arrival, which readers of where it stands need not have. */
export const QUESTION_WALK = walkOver(
  Atom.make((get) =>
    stopsAmong(
      get,
      questionGroupsWith(get, get(workListsAtom).questions, groupingWith(get)).flatMap(
        ({ items }) => items,
      ),
    ),
  ).pipe(Atom.keepAlive),
  { keys: ["q", "Shift+q"], press: NEXT_QUESTION },
);
// The walk within one region: every stop whose item the region holds, in page order.
const walkWithin = (region: Element) =>
  walkOver(
    Atom.make((get) => {
      const held = new Set(readWork(get, region).user.map(({ id }) => id));
      const items = get(workListsAtom).questions.filter(({ id }) => held.has(id));
      return stopsAmong(get, inWalkOrder(get, items));
    }),
    { keys: [], press: null, region },
  );

/** Whether one of Questions' items is arrived at on `node`. */
export const questionsList = (node: Element | null) =>
  Boolean(node && QUESTION_WALK.on(readAtom, locationAt(node)));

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
    const intent = retainUserIntent();
    return Boolean(await openPageThread(stop.message ?? stop.id, { part, intent }));
  }

  // The last question the user stood on, which a tally's step goes on from, since the
  // press takes them off it. They stand on one they went to by any way but Tab, which
  // passes over what it crosses, or one they act in.
  let last: { key: string | null; place: WeakRef<Element> } | null = null;
  const follow = () => {
    const at = currentLocationOrigin();
    // Beside the questions a thread asks, as on a tally there, they are on none.
    if (!at?.place || questionAsked(readAtom, at.node)) return;
    const key = QUESTION_WALK.on(readAtom, at);
    if (key || questionAt(readAtom, at.node))
      last = { key, place: new WeakRef(at.place) };
  };
  yield* registered(() =>
    onCurrentLocation((_node, cause) => {
      if (cause !== "step") follow();
    }),
  );
  yield* registered(() =>
    onUserInput((event) => {
      const key = event instanceof KeyboardEvent ? event.key : "";
      // The first Tab off a caret, which no focus told of, leaves where it stands.
      if (!MODIFIER_KEYS.includes(key) && (key !== "Tab" || !focused(readAtom)))
        follow();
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
    const place = last?.place.deref();
    // A pointer presses what the window shows. Tab to the control may have scrolled the
    // question away.
    if (last && place && (!pressing() || seenAtRest(place))) {
      const { key } = last;
      if (key && readAtom(inRegion.stops).some((stop) => stop.key === key))
        return step({ stop: key });
      if (place.isConnected && under(place, region)) return step(locationAt(place));
    }
    const reading = readingBlock(readingRegionFor(region) ?? null, region);
    return step(reading ? { node: reading, place: reading, kind: "view" } : here);
  }

  return { walk, arriveAtItem, goToQuestion, nextWithin };
});
