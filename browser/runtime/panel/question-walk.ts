/* Going to a question or a task, and the question walk, `q` and Shift+`q`.

   `PageNavigation.goTo` takes a record's id from a widget's `Navigate`, a card of
   Questions or Tasks, or the Page Map. `stopOf` (question-stops.ts) alone decides where
   a record is arrived at, for it and for the walk.

   Every question on the page has a seat, whoever it
   waits on, in the order the panel's Questions lists them (question-stops.ts), one for
   each place a question is arrived at. `q` goes to the next seat waiting on the user
   after the one they are at or last let go of; only from a place at no question does it
   take the nearest. What waits is the server's reading, less a thread the page draws
   resolved before the server has the resolve. While none waits on them, `q` goes through
   the open questions that are with the agent, as one they commented on is until it
   replies, since they can still answer those (`openQuestions`).

   Each stop is arrived at by its item's owner: a widget's question by the question view,
   a thread by the opening `t` uses, and an action handed back, which has none, by travel.
   A step to a thread lands as `openingPart` (records/thread/focus.ts) says: in its reply
   for a mouse's press, and for `q` or a finger on the message that asks, where a card's
   Show lands too, since Reply stands beside it.

   A widget's own Next question steps the walk too, or as much of it as one region of the
   page holds (`nextQuestion`). Pressed from outside that region, or from the widget
   itself, it goes on from the seat the user last went to there, else from what they see.

   Experimental: change this freely. */
import { Atom, Effect, Layer } from "/vendor/effect.js";
import { readAtom, weakFamily, type AtomRead } from "../base/state-atom.js";
import { onLocationChange } from "../dom/focus.js";
import { backgroundFlash } from "../dom/motion.js";
import type { Arrival } from "../dom/arrival-plan.js";
import { resolveAnchor } from "../readings/anchor-resolution.js";
import { targetPlace, targetRange } from "../readings/resolved-target.js";
import type { Anchor } from "../../types/domain.js";
import { createQuestionArrival } from "../features/question-view.js";
import { PageNavigation, AnchorTravel } from "../records/app-services.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { registered } from "../lib/effect-helpers.js";
import { isWithin } from "../lib/composed-tree.js";
import { closestAcross } from "../shared/shadow-tree.js";
import { drawnWidget } from "../readings/references.js";
import { alreadyShown } from "../readings/landing-scroll.js";
import { pageReadingBlock, readingBlock } from "../readings/reading-place.js";
import { readingRegionFor } from "../readings/reading-regions.js";
import {
  placeOf,
  questionAsked,
  questionAt,
  questionHolding,
} from "../records/current-target.js";
import { History } from "../records/history.js";
import { questionEnding } from "../records/questions/answer.js";
import { QUESTION_CARD } from "../records/questions/view-elements.js";
import { showHeld } from "../records/thread/deferred-updates.js";
import { openingPart } from "../records/thread/focus.js";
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
import { isNews } from "../shared/thread-readings.js";
import type { CurrentWorkListItem as WorkListItem } from "../state/work-list-api.js";
import type { WidgetIdentity } from "../state/widget-output.js";
import { Notifications } from "../transport/notifications.js";
import {
  heldQuestions,
  questionStop,
  seatOf,
  stopElement,
  type QuestionStop,
} from "./question-stops.js";
import { PanelStore } from "./panel-state.js";
import { workListTitleWith } from "./work-list-title.js";

type PlacedStop = QuestionStop &
  Stop & {
    record: WorkListItem["record"];
    open: boolean;
    waits: boolean;
    holds: readonly string[];
  };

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
  const seats = new Map<Element | string, PlacedStop>();
  for (const item of heldQuestions(get)) {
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
    const open = item.record.next_actor !== null && !resolved;
    const waits = open && item.record.next_actor === "user";
    const before = seats.get(at);
    const holds = [...(before?.holds ?? []), item.id];
    if (before && (!waits || before.waits)) {
      seats.set(at, { ...before, holds, open: before.open || open });
      continue;
    }
    seats.set(at, {
      ...stop,
      holds,
      record: item.record,
      place,
      open,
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
      return element && isWithin(at.place, element);
    });
  return seat ? seat.key : null;
}

type ActiveWalk = Omit<Walk<PlacedStop>, "arrive" | "landed">;
// The walk, or as much of it as `region` holds.
const walkOver = (region: Element | null): ActiveWalk => {
  const seats = Atom.make((get) => {
    const all = get(seatsAtom);
    if (!region) return all;
    const work = readWork(get, region);
    const held = new Set([...work.all, ...work.user].map(({ id }) => id));
    return all.filter(
      ({ record, place }) => held.has(record.id) || (place && isWithin(place, region)),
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

export const pageNavigationLayer = Layer.effect(
  PageNavigation,
  Effect.gen(function* () {
    const panel = yield* PanelStore;
    const walks = yield* Walks;
    const notifications = yield* Notifications;
    const travel = yield* AnchorTravel;
    const history = yield* History;
    const { arrive, openPageThread } = travel;
    const arriveAtRecord = createQuestionArrival({
      ...travel,
      prepareNavigationStep: history.prepareNavigationStep,
    });
    function arriveAtElement(find: () => Element | null) {
      const intent = retainUserIntent({ available: () => Boolean(find()) });
      const where = find();
      if (!where) return Promise.resolve(false);
      const departure = history.prepareNavigationStep();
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
    // The words a folded suggestion left, tinted as a followed link's place is, since
    // nothing else there says which they are.
    async function arriveAtPassage(anchor: Anchor) {
      const arrival = (): Arrival | null => {
        const target = resolveAnchor(anchor);
        const focus = targetPlace(target);
        const where = targetRange(target) ?? focus;
        return where && { where, focus, scroll: [{ at: where }] };
      };
      const intent = retainUserIntent({ available: () => Boolean(arrival()) });
      const first = arrival();
      if (!first) return false;
      const departure = history.prepareNavigationStep();
      departure.plan(first.where);
      const arrived = await arrive(arrival, { intent, departure });
      const place = arrived && targetPlace(resolveAnchor(anchor));
      if (place) backgroundFlash(place);
      return arrived;
    }
    // An answered question is arrived at the same way, to review or revise it.
    async function arriveAt(
      stop: QuestionStop,
      opens: ReturnType<typeof openingPart>,
      from: Element | null = null,
    ) {
      if (stop.kind === "question")
        return Boolean(await arriveAtRecord(stop.question, from));
      if (stop.kind === "passage") return arriveAtPassage(stop.anchor);
      if (stop.kind === "subject")
        return arriveAtElement(() => stopElement(readAtom, stop));
      if (stop.message) showHeld(stop.id);
      const part = opens === "thread" && stop.message ? "message" : opens;
      const focus = stop.message ? "visible" : true;
      return Boolean(await openPageThread(stop.message ?? stop.id, { part, focus }));
    }

    // The seat the user last went to, which a tally's step goes on from, or null once
    // they went anywhere else. Tab passes over what it crosses, so it changes neither.
    let last: string | null = null;
    yield* registered(() =>
      onLocationChange((node, cause) => {
        if (cause !== "step" && node)
          last = QUESTION_WALK.on(readAtom, locationAt(node, placeOf(readAtom, node)));
      }),
    );
    const arriving = (walk: ActiveWalk): Walk<PlacedStop> => ({
      ...walk,
      // The stop's own line opens where Questions stands.
      arrive: (stop) =>
        Effect.promise(() => {
          if (panel.peek().workListTab === "user") panel.setOpenItems(stop.holds);
          return arriveAt(stop, openingPart());
        }),
    });
    const questions = arriving(QUESTION_WALK);
    const openQuestions = {
      ...questions,
      stops: Atom.make((get) => get(seatsAtom).filter(({ open }) => open)),
    };
    // A control's press steps these, and no key goes on with them.
    const within = weakFamily((region: Element) => arriving(walkOver(region)));
    const pressed = arriving({ ...QUESTION_WALK, keys: [] });

    // A question that waits says where it stands in the walk only where the user is then
    // on its own stop: one Questions doesn't hold can stand inside a stop that waits. One
    // that doesn't wait is on no stop: going there from Questions leaves the walk
    // standing, while a widget that goes there ends it and says how the question ended.
    async function goTo(id: string, from?: WidgetIdentity) {
      const record = readWork(readAtom).byId.get(id);
      if (!record) return false;
      const stop = questionStop(record);
      const arrived = await arriveAt(stop, "thread", from && drawnWidget(from));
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

    function nextQuestion(region: Element | null, from: WidgetIdentity) {
      const walk = region ? within(region) : pressed;
      const step = (from: WalkOrigin | { stop: string }) => walks.step(walk, 1, from);
      const here = walkOrigin();
      const on = here.kind === "current-location" || here.kind === "enter";
      const widget = drawnWidget(from);
      const onWidget = widget && isWithin(here.node, widget);
      if (on && !onWidget && (!region || isWithin(here.place, region)))
        return step(here);
      if (last && readAtom(walk.seats!).some(({ key }) => key === last))
        return step({ stop: last });
      const reading = region
        ? readingBlock(readingRegionFor(region) ?? null, region)
        : pageReadingBlock();
      return step(reading ? { node: reading, place: reading, kind: "view" } : here);
    }

    return PageNavigation.of({
      navigateToDatum: travel.navigateToDatum,
      restoreSelection: travel.restoreSelection,
      goTo,
      nextQuestion,
      questions,
      openQuestions,
    });
  }),
);
