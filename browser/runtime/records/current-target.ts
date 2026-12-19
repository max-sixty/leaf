/* The current target: the page node represented by the current browser location.
   Every feature reads this interpretation (glossary, Current target).

   An ordinary page node represents itself. So does a node inside any question source,
   answered or not: a question in a reply is the user's current target when
   they work on it, rather than the page question the thread discusses.

   A presentation can represent its source target in authored flow or chrome, as its
   owner declares with `declareSide`: a margin cluster or thread card, a details shelf's
   note, a floating panel's thread target, or an On card's question. A control inside
   such a presentation resolves through that declaration unless it belongs to a
   question of its own. Unclaimed chrome, including the panel's row, menu and lists,
   has no page target; a comment from there addresses the whole page.

   Each feature derives its answer from that target: the question view finds the
   question source or the group it stands at alone; `c` and `e` use its semantic
   target; walks use its position in page order. An open question represented by its
   card still wears its ring and takes its digits. At an element represented by its own
   thread, `c` continues the thread, `r` settles it, and `m` and `t` step from the target.
   A thread's view stands at the thread's target but is in the question the thread asks
   now, where it asks one (`questionAsked`): that question wears the ring, takes the
   digits and is the walk's stop the user is on, from anywhere in the view.

   Current location does not imply arrival at the target. The floating panel shows a
   thread or question beside the page (`declareSide`'s `beside`). Features that follow
   an arrival, such as the margin card and its folded pins, use `arrivalOf`, which
   excludes those presentations. Chrome is appended after the page, so measuring its
   DOM position would incorrectly place the user after every question and thread.

   `currentLocationOrigin` reads focus, then the caret (dom/native-selection.js,
   `userCaret`), then the page place the floating panel holds while the user stands in it
   (`holdPagePlace`), returning null when none identifies a page location. A selected
   tab starts a walk inside its controlled panel without changing comment targets.

   Every walk (`t`, `m`, a tally's Next On Me) pages through its stops by one rule, read
   from one origin (`walkOrigin`): the node the user's place was read from, the place
   it stands for, and whether that is a current location. The user is on a stop while
   their current location is in the stop's destination, where the walk's own arrival
   puts them: a question's place or a presentation of it, a thread's view. A press
   steps off that stop to its neighbour. Anywhere else the user is at most at a stop,
   and the press arrives at the stop at their place (`stepFrom`), else at the nearest
   one in the press's direction. A thread's target, with the thread's card open beside
   it, is at the thread and not on it. With no current location, a walk starts at what
   the user let go of (dom/focus-layers.js, `onLetGo`) while they still see it, since letting go
   leaves them beside it rather than anywhere else, until they go on from there by
   standing on another page place or by pressing, wheeling or touching the page; failing
   that, at what they see, from the block they read (readings/reading-place.js,
   `pageReadingBlock`), or a stop on screen ahead of it (`stepFrom`). Only what they saw as
   they let go leaves them beside it: a key pressed after scrolling away lets go of focus
   they no longer see (panel/page-keys/controller.js), and scrolling back to it doesn't put
   them there again. A general thread has no place on the page, so letting go of its view
   holds the thread until the user moves to another place or stop, clicks, wheels,
   touches or chooses a scroll (`scrollChoices`, dom/scrolling.js), ignoring layout
   shifts. Neither is on a stop. Stepping into the panel's row, menu or lists keeps it,
   those holding no page place or stop, and pressing Escape out of those lists keeps it
   too. So a walk, Escape and the walk again returns to the stop the user left, and a
   second press goes on from it. Every page walk steps through `stepWalk`, backed by
   `records/walk-cursor.js`: while a walk's own arrival is still in flight, another
   press of that walk steps from its in-flight target instead of stale DOM focus, and
   any other user input retires the flight so the next press reads the user's settled
   place afresh.
   `stepFrom` orders destinations by rendered
   position (`renderedOrder`, lib/shadow-tree.js), including positions within a widget's
   shadow tree rather than substituting its host. */
import { ListNavigation } from "/vendor/effect-ui.js";
import { answers } from "../dom/keyboard/bindings.js";
import { MODIFIER_KEYS } from "../dom/control-selectors.js";
import { scrollChoices, scrollsFor } from "../dom/scrolling.js";
import { selectionAtom, userCaret } from "../dom/native-selection.js";
import { focused, onCurrentLocation } from "../dom/focus.js";
import {
  createStateAtom,
  eventInvalidation,
  invalidate,
  invalidation,
  readAtom,
  type AtomRead,
} from "../base/state-atom.js";
import { watchScrollEnds } from "../dom/arrivals.js";
import { onLetGo } from "../dom/focus-layers.js";
import { userInputLayer } from "../dom/user-inputs.js";
import { getService } from "../base/document-context.js";
import { Notifications, type FieldPress } from "../transport/notifications.js";
import { beginWalk, walkPositionLabel } from "./walk-position.js";
import type { WalkReader } from "./walk-position.js";
import {
  IDLE,
  beginStep,
  onInputEvent,
  onLetGoEvent,
  onLocationEvent,
  readParked,
  settleStep,
} from "./walk-cursor.js";
import type { WalkCursor, WalkId } from "./walk-cursor.js";
import { seenAhead } from "../readings/scroll-containers.js";
import { drawnThreadId, THREAD, wholeThread } from "./thread/selectors.js";
import { threadNamed, threadStateAtom } from "./thread/state.js";
import { questionPlace, questionSource, readWork } from "./questions/place.js";
import { ON_CARD } from "./questions/view-elements.js";
import {
  byRenderedOrder,
  isElement,
  composedParentNode,
  renderedOrder,
  renderedUnder,
  under,
  closestAcross,
  excludedByInert,
} from "../lib/shadow-tree.js";
import { eventSource } from "../base/pointer.js";
import { pressOf } from "../base/field-keys.js";
import { pageReadingBlock, seenWhereRead } from "../readings/reading-place.js";
import { inChrome, MESSAGE_BODY } from "../base/ui-marks.js";
import type { Question, Task } from "../state/semantic-application.js";
import {
  threadAskedQuestions,
  type QuestionContexts,
  type QuestionPlaceNames,
} from "../state/questions/source.js";
import type { WorkingPlace } from "../base/held-place.js";
import type { Step } from "../dom/keyboard/bindings.js";

type Side = (get: AtomRead, node: Element) => Element | null;
// Each side's reading, and whether it shows its target beside the page.
const sides: Map<Side, boolean> = new Map();

// A presentation owner's reading of the source target one of its nodes shows, or null,
// read through the `get` of the reading that asks. A side is asked of the node the user
// is on, inside any shadow tree it is in, so each climbs across shadow roots to its own
// surface. A side `beside` the page, as the floating panel is, shows its target away
// from it: the user’s current target is that page target but has not arrived at it
// (`arrivalOf`).
export function declareSide(bridge: Side, { beside = false } = {}) {
  sides.set(bridge, beside);
  return () => sides.delete(bridge);
}

// The innermost question whose source, or whose own place, is or holds `node`: the
// group the author declares round a widget, or the element a task is on. A group
// holding several sources cannot identify one of them on its own, so only a source
// stands for such a question (`questionPlace`). Questions nest, as a question
// inside a proposal's new text does, so the nearest place holding the node names the
// question rather than the kind of place: in the inner question's group the user is
// on that question, not on the proposal whose source holds it. Of two standing at one
// place, the first the list names it. The candidates are a list with its place names
// (state/questions/source.js, `questionPlaceNames`), the inventory's own
// (`readWork(get)`) or a selection's, such as a walk's stops, each placed as the
// inventory's `contexts` place them. Only the questions whose place names one of the
// node's ancestors are placed, so a keystroke, which asks this many times, costs the
// node's depth rather than the list.
export function questionHolding(
  candidates: PlacedList & { contexts: QuestionContexts },
  node: Node | null,
) {
  if (!node) return null;
  const scope = closestAcross(node, MESSAGE_BODY);
  const holds = (element: Element | null) => element && under(node, element);
  let held: { item: Question | Task; at: Element } | null = null;
  for (const item of questionsAround(candidates, node)) {
    const { source, node: target } = questionPlace(item, candidates, scope);
    const at = holds(source) ? source : holds(target) ? target : null;
    if (at && (!held || (at !== held.at && under(at, held.at)))) held = { item, at };
  }
  return held?.item ?? null;
}

// A list of questions with where each id that names a place stands in it.
type PlacedList = {
  all: readonly (Question | Task)[];
  placeNames: QuestionPlaceNames;
};

// The questions of a list whose place an id on `node`'s path names, each once, in
// the list's order: those whose source or context could hold it. The walk costs the
// node's depth, not the list.
export function questionsAround(
  { all, placeNames }: PlacedList,
  node: Node,
): (Question | Task)[] {
  const near = new Set<number>();
  for (let at: Node | null = node; at; at = composedParentNode(at)) {
    if (!isElement(at) || !at.id) continue;
    for (const order of placeNames.get(at.id) ?? []) near.add(order);
  }
  return [...near].sort((a, b) => a - b).map((order) => all[order]!);
}

export const placeOf = (get: AtomRead, node: Node | null | undefined) =>
  placeFrom(get, node, new Set(), true);
// Where the user has arrived on the page: where they are, unless a side beside the
// page shows the node, which arrives nowhere.
export const arrivalOf = (get: AtomRead, node: Node | null | undefined) =>
  placeFrom(get, node, new Set(), false);
// The question, answered or not, holding the place `node` stands for, read from the
// inventory the state publishes with its place names, so the lookup costs the node's
// depth (`questionHolding`). DOM containment says where the node is; it never decides
// whether the question belongs to that inventory.
export const questionAt = (get: AtomRead, node: Node | null | undefined) =>
  questionHolding(readWork(get), placeOf(get, node));

// The question, answered or not, the user at `node` is in: the question a thread's view
// asks them (`questionAsked`), else the one holding the place the node stands for
// (`questionAt`). The decision stamp and the digits read it.
export const questionIn = (get: AtomRead, node: Node | null | undefined) =>
  questionAsked(get, node) ?? questionAt(get, node);

// The question a thread asks the user at `node`, where `node` is in a view of the thread
// outside any question drawn there: the first still open of those drawn in the agent's
// latest message in it. A thread and the question it asks are one target, as a
// question and the thread about it are, and the question comes before the question
// the thread is about: it is what the thread asks of the user now, drawn where they are
// reading, while the question stands on the page, where they answer it. A message
// asking several moves the user on to the next one still open as they answer, as a form
// does. Once none is open the thread asks nothing, and the view stands for the
// question it is about again, so a digit there never revises an answer given in the
// thread; Tab and a click reach the question for that. The thread asks what its newest
// agent message asks: a question an older message left open stays in On Me, where `m`
// reaches it.
export function questionAsked(get: AtomRead, node: Node | null | undefined) {
  const view = closestAcross(node ?? null, THREAD);
  if (!view) return null;
  const whole = wholeThread(view);
  const inventory = readWork(get);
  const held = questionHolding(inventory, node ?? null);
  if (held && under(questionPlace(held, inventory, whole).source, whole)) return null;
  const thread = threadNamed(drawnThreadId(view) ?? "", get(threadStateAtom));
  // The live open widget questions this drawing of the thread draws, in rendered order.
  const drawn = byRenderedOrder(
    threadAskedQuestions(thread).filter((item) => questionSource(item, whole) !== null),
    (item) => questionSource(item, whole),
  );
  return drawn[0] ?? null;
}

function placeFrom(
  get: AtomRead,
  node: Node | null | undefined,
  visited: Set<Element>,
  countBeside: boolean,
): Element | null {
  const at = node instanceof Element ? node : node?.parentElement;
  if (!at || at === document.body || visited.has(at)) return null;
  visited.add(at);
  const inventory = readWork(get);
  // A question is the user's current action wherever it is rendered. A source-linked
  // presentation may otherwise stand in authored flow as well as fixed chrome.
  if (questionHolding(inventory, at)) return at;
  for (const [side, beside] of sides) {
    const place = side(get, at);
    if (place && beside && !countBeside) return null;
    if (place)
      return inChrome(place) && !questionHolding(inventory, place)
        ? placeFrom(get, place, visited, countBeside)
        : place;
  }
  return inChrome(at) ? null : at;
}

// The panel's views of one thread or one question, where a user stands even when the
// thread or question has no place on the page.
const PLACELESS = `${THREAD}, ${ON_CARD}`;

// The page place a surface beside the page holds while the user stands in it, as the
// floating panel holds where they stepped in from (`readPlace`, history.js). It is still
// their place on the page, so `z` aligns it and a walk pressed there starts on it.
let heldPlace: () => WorkingPlace | null = () => null;
export function holdPagePlace(read: typeof heldPlace) {
  heldPlace = read;
}
export const heldPagePlace = () => heldPlace()?.focus?.deref() ?? null;
// The thread drawn around `node`, by its logged id.
const threadOf = (node: Element | null) => drawnThreadId(closestAcross(node, THREAD));

// `thread` names the thread a current location is in, and the thread an `at` origin
// let go of.
export type WalkOrigin =
  | {
      node: Element | null;
      place: Element | null;
      kind: "at" | "view" | "enter";
      thread?: string | null;
    }
  | {
      node: Element | null;
      place: Element | null;
      kind: "current-location";
      thread: string | null;
    };

// A current location at `node`, standing for `place`, in the thread drawn around it.
export const locationAt = (
  node: Element,
  place: Element | null = node,
): WalkOrigin => ({
  node,
  place,
  kind: "current-location",
  thread: threadOf(node),
});

type Cursor = WalkCursor<unknown, WeakRef<Element>, WeakRef<Element>>;
// Where the user stands among the walks (records/walk-cursor.js), which each walk's
// reader follows through `get` (`walkCursorHolds`).
const cursor = createStateAtom<Cursor>(IDLE);
let nextFlightToken = 0;
let flightHandle: {
  token: number;
  keys: readonly string[];
  ready: Promise<boolean> | null;
} | null = null;

// A current location origin can step off its current stop. An `at` origin arrives at
// its place; a `view` origin, read from what the window shows, arrives at a stop the
// user sees before it (`stepFrom`); an `enter` origin starts inside its region, from
// either direction.
// A selected tab enters its panel instead of being on a question it may hold. Each
// names the element it was read from, `node`, and the thread the user is in, `thread`;
// `place` is null for a thread with no place on the page. Focus and the caret are read
// through `get`, so a reading that asks follows the user as they move.
export function currentLocationOrigin(get: AtomRead = readAtom): WalkOrigin | null {
  for (const { node, place, thread } of locations(get)) {
    // A thread or a question with no page place, such as a general thread open in the
    // panel or a task on the whole page on its On card, is still where a user in it is.
    if (place?.isConnected || closestAcross(node, PLACELESS)) {
      const tab = place?.closest('[role="tab"][aria-selected="true"]');
      const panel = tab?.ariaControlsElements?.[0];
      return panel
        ? { node, place: panel, kind: "enter" }
        : { node, place, kind: "current-location", thread };
    }
  }
  return null;
}

// Each node the user's place can be read from, nearest first, with the place it stands
// for. The focused node comes first, unless focus rests on the body. The caret comes
// next (`userCaret`), since a selection names where a reader is as surely as focus does,
// unless inert content or Leaf's chrome holds it. A press in the chrome puts focus there,
// so a caret it holds while focus is elsewhere is one the user has left. Escape after a
// send moves focus out of the card while its reply still holds the caret and before the
// card turns inert, and a walk from that caret would find the user still on the card's
// thread.
// Last comes the place the panel's hold read as the user stepped in, since what showed
// it then, such as a margin card, may be put away by the step. The hold keeps the node
// only weakly, so a card put away may be collected, and the thread the user was in comes
// from the id the hold read with it. That id names only a thread drawn in Leaf's chrome
// (`readPlace`, history.js), so a node still alive, as on a seat in the page's flow,
// names its own.
function* locations(get: AtomRead): Generator<{
  node: Element | null;
  place: Element | null;
  thread: string | null;
}> {
  const at = focused(get);
  get(selectionAtom);
  const caret = userCaret()?.element;
  for (const node of [
    at === document.body ? null : at,
    caret && !inChrome(caret) && !excludedByInert(caret) ? caret : null,
  ])
    if (node)
      yield {
        node,
        place: placeOf(get, node),
        thread: threadOf(node),
      };
  const held = heldPlace();
  if (!held) return;
  const node = held.focus?.deref() ?? null;
  yield {
    node,
    place: held.place?.deref() ?? null,
    thread: threadOf(node) ?? held.thread?.id ?? null,
  };
}

// DOM adapter for the pure walk-cursor state machine (records/walk-cursor.js): translates
// let-go, focus changes and user inputs into cursor transitions.
onLetGo((node) => {
  const place = placeOf(readAtom, node);
  const thread = threadOf(node);
  cursor.set(
    onLetGoEvent(
      cursor.peek(),
      place
        ? seenAhead(place)
          ? {
              kind: "placed",
              node: new WeakRef(node),
              place: new WeakRef(place),
              thread,
            }
          : { kind: "clear" }
        : thread
          ? { kind: "placeless", thread, scrollChoice: scrollChoices() }
          : { kind: inChrome(node) ? "chrome" : "clear" },
    ),
  );
});
onCurrentLocation((node) => {
  const hasTarget = Boolean(
    node && (placeOf(readAtom, node) || closestAcross(node, PLACELESS)),
  );
  cursor.set(onLocationEvent(cursor.peek(), hasTarget));
});
const LEAVING = new Set(["pointerdown", "wheel", "touchstart"]);
/** Each of the user's inputs moves the walk's cursor: one that leaves the page or scrolls
 *  it ends a walk, and a key that walks on keeps it. Heard for as long as the root
 *  stands. */
export const currentTargetInputsLayer = userInputLayer((event) => {
  const isKeydown = event instanceof KeyboardEvent && event.type === "keydown";
  const modifier = isKeydown && MODIFIER_KEYS.includes(event.key);
  const was = cursor.peek();
  const keepsWalk =
    isKeydown &&
    was.tag === "stepping" &&
    was.chaining &&
    flightHandle?.token === was.token &&
    flightHandle.keys.some((key) => answers(key, pressOf(event)))
      ? was.walk
      : null;
  const now = onInputEvent(was, {
    leavingPage: LEAVING.has(event.type) && !inChrome(eventSource(event)),
    scrollKey: scrollsFor(event),
    modifier,
    keepsWalk,
  });
  cursor.set(now);
  if (now.tag !== "stepping" || !now.chaining) flightHandle = null;
});

const parkedTarget = (at: Cursor) =>
  readParked(at, {
    isPlaceVisible: (ref) => {
      const place = ref.deref();
      return Boolean(place?.isConnected && seenAhead(place));
    },
    currentScrollChoice: scrollChoices(),
  });

// What the window shows moves as a scroll settles and as the window resizes, which can
// take the place the user is parked at out of view without moving the cursor.
const scrollSettled = invalidation();
watchScrollEnds(() => invalidate(scrollSettled));
const resized = eventInvalidation(window, "resize");

/** Whether `walk` is still mid-step or the user is parked on the page after letting go of
 *  a stop (`walk-cursor.js`), so the walk's pips stay standing until they move on. Read
 *  through `get`, it follows the cursor, where the user is, and, while they are at
 *  nothing, what the window shows, which decides whether the place they are parked at is
 *  still in view. */
export function walkCursorHolds(walk: WalkId, get: AtomRead) {
  const at = get(cursor.atom);
  if (at.tag === "stepping" && at.walk === walk) return true;
  const here = focused(get);
  if (here && here !== document.body) return false;
  get(scrollSettled);
  get(resized);
  return parkedTarget(at) !== null;
}

// Where a walk starts: the user's current location, else what they let go of while they
// still see it (or before they choose a scroll for a placeless thread), else what the
// viewport shows, each read where the glides under way leave it
// (readings/scroll-containers.js, `seenAhead`; readings/reading-place.js,
// `readingBlock`). Only a current location can be on a stop; the others are `at` one,
// and the viewport's is a `view`.
export function walkOrigin(): WalkOrigin {
  const here = currentLocationOrigin();
  if (here) return here;
  const parked = parkedTarget(cursor.peek());
  if (parked) {
    if (parked.kind === "placed") {
      const place = parked.place.deref();
      if (place) {
        const node = parked.node.deref();
        return {
          node: node?.isConnected ? node : place,
          place,
          kind: "at",
          ...(parked.thread ? { thread: parked.thread } : {}),
        };
      }
    } else {
      const block = pageReadingBlock();
      return {
        node: block,
        place: block,
        kind: "at",
        thread: parked.thread,
      };
    }
  }
  const block = pageReadingBlock();
  return { node: block, place: block, kind: "view" };
}

// Drive one step of a page walk (`t`, `m`, `h`) through the shared walk-cursor state
// machine: chains rapid presses from the in-flight target, stays put when already on
// the only stop, accumulates stops stepped off or through (`trackLeft`), and reports
// the walk's position once the latest step settles (synchronously for sync arrivals).
export function stepWalk<T, K = unknown>({
  walk,
  keys,
  dir,
  target,
  stops,
  identity,
  origin,
  resolveSettled,
  trackLeft,
  arrive,
  position,
  onLanded,
}: {
  walk: WalkId;
  keys: readonly string[];
  dir: Step;
  target?: T | undefined;
  stops: readonly T[];
  identity: (stop: T) => K;
  origin?: WalkOrigin;
  resolveSettled: (settled: WalkOrigin) => {
    current: T | null | undefined;
    next: T | null | undefined;
    stay?: boolean;
  };
  trackLeft?: (key: K) => boolean;
  arrive: (stop: T) => boolean | Promise<boolean | undefined>;
  position: {
    noun: string | null;
    read: WalkReader;
    about?: string | null;
    qualifier?: string;
    press?: FieldPress | null;
    jump?: ((index: number) => unknown) | null;
  };
  onLanded?: (closeLeft: readonly K[]) => void;
}): Promise<boolean> {
  const byKey = new Map(stops.map((stop) => [identity(stop), stop]));
  const stopKeys = [...byKey.keys()];
  const was = cursor.peek();
  const baseState =
    origin && was.tag === "stepping" && was.chaining
      ? { ...was, chaining: false }
      : was;
  const { state, outcome } = beginStep<K, WeakRef<Element>, WeakRef<Element>>(
    baseState as WalkCursor<K, WeakRef<Element>, WeakRef<Element>>,
    {
      walk,
      dir,
      ...(target !== undefined ? { target: identity(target) } : {}),
      stops: stopKeys,
      nextToken: () => ++nextFlightToken,
      ...(trackLeft ? { trackLeft } : {}),
      resolveSettled: () => {
        const settled = resolveSettled(origin ?? walkOrigin());
        return {
          current: settled.current != null ? identity(settled.current) : null,
          next: settled.next != null ? identity(settled.next) : null,
          ...(settled.stay !== undefined ? { stay: settled.stay } : {}),
        };
      },
    },
  );
  cursor.set(state);
  if (outcome.kind === "empty") {
    if (state.tag !== "stepping" || !state.chaining) flightHandle = null;
    return Promise.resolve(false);
  }
  const report = (stop: T) => {
    getService(Notifications).announce(
      beginWalk(walk, position.read, {
        about: position.about ?? null,
        press: position.press ?? null,
        jump: position.jump ?? null,
      }) ??
        walkPositionLabel(
          position.noun,
          stops.indexOf(stop) + 1,
          stops.length,
          position.qualifier ?? "",
        ),
    );
  };
  const targetStop = byKey.get(outcome.target)!;
  if (outcome.kind === "stay") {
    flightHandle = null;
    report(targetStop);
    return Promise.resolve(true);
  }
  if (outcome.kind === "reuse") {
    return flightHandle?.token === outcome.token && flightHandle.ready
      ? flightHandle.ready
      : Promise.resolve(true);
  }
  const handle = {
    token: outcome.token,
    keys,
    ready: null as Promise<boolean> | null,
  };
  flightHandle = handle;
  const finish = (arrived: boolean) => {
    const settled = settleStep(cursor.peek(), outcome.token, arrived);
    cursor.set(settled.state);
    if (flightHandle === handle) flightHandle = null;
    if (!settled.active) return false;
    onLanded?.(settled.closeLeft as readonly K[]);
    report(targetStop);
    return true;
  };
  const arrival = arrive(targetStop);
  if (typeof arrival === "boolean") return Promise.resolve(finish(arrival));
  const ready = arrival.then(
    (arrived) => finish(Boolean(arrived)),
    () => finish(false),
  );
  handle.ready = ready;
  return ready;
}

// The item a walk over `list` steps to in direction `dir` from `here`, a place on the
// page. `list` is in page order with its
// unplaced items last, and `placeOfItem` reads an item's place, or null. The step takes
// the nearest item on its side of `here`, else comes round to the far end. An item whose
// place holds `here`, such as a thread on the paragraph the caret is in, is the nearest
// either way: the user is at it without being on it, so the press arrives there. An
// item with no place stands after every placed one, so it is ahead of any place. A
// caller whose user is on an item steps off it with `ListNavigation.step` instead; with
// no `here` the walk enters at the end it faces. An `enter` origin reaches its
// contained stops first, from the end the direction faces, before leaving it. `at` is
// an item the caller finds the user at by a reading of its own, as a thread drawn
// with the place they stand at is (thread/destination.js, `threadAtCurrentLocation`),
// and the press arrives there.
//
// A `view` origin is the block the user reads, the first of the window's words in their
// column, but a stop is something the user sees whatever its words: a question of
// options alone, a figure, a widget drawing its own. So the first stop ahead of that
// block that they see where they read it (readings/reading-place.js, `seenWhereRead`) is where they
// are, and either press arrives there rather than passing a question in view for the
// paragraph below it. Only the stops ahead of the block are measured.
export function stepFrom<T>(
  list: readonly T[],
  { place: here, kind }: WalkOrigin,
  dir: Step,
  placeOfItem: (item: T) => Element | null,
  at: T | null = null,
) {
  // A step from outside `rows` lands on the end of `rows` that it faces.
  const enter = (rows: readonly T[]) =>
    rows[ListNavigation.step(-1, rows.length - 1, dir)];
  if (kind === "view" && here) {
    const seen = seenWhereRead(here);
    let first: [T, Element] | null = null;
    for (const item of list) {
      const place = placeOfItem(item);
      if (
        place &&
        renderedOrder(place, here) < 0 &&
        (!first || renderedOrder(place, first[1]) < 0) &&
        seen(place)
      )
        first = [item, place];
    }
    if (first) return first[0];
  }
  if (at !== null) return at;
  if (!here) return enter(list);
  if (kind === "enter") {
    const inside = list.filter((item) => {
      const place = placeOfItem(item);
      return place && renderedUnder(place, here);
    });
    if (inside.length) return enter(inside);
  }
  const reach = list.filter((item) => {
    const place = placeOfItem(item);
    if (!place) return dir > 0;
    return renderedUnder(here, place) || Math.sign(renderedOrder(here, place)) === -dir;
  });
  return enter(reach) ?? enter(list);
}

// The question holding the user's place, answered or not: where letting go lands, and
// the extent of what `c` counts as the element they are at.
export function heldQuestion(get: AtomRead, node = focused(get)) {
  const inventory = readWork(get);
  const place = placeOf(get, node);
  const scope = closestAcross(place, MESSAGE_BODY);
  return questionPlace(questionHolding(inventory, place), inventory, scope).node;
}
