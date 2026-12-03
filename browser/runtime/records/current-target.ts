/* The current target: the page node represented by the current browser location.
   Every feature reads this interpretation (glossary, Current target).

   An ordinary page node represents itself. So does a node inside any obligation source,
   answered or not: an obligation in a reply is the user's current target when
   they work on it, rather than the page obligation the thread discusses.

   A presentation can represent its source target in authored flow or chrome, as its
   owner declares with `declareSide`: a margin cluster or thread card, a details shelf's
   note, a floating panel's thread target, or an On card's obligation. A control inside
   such a presentation resolves through that declaration unless it belongs to an
   obligation of its own. Unclaimed chrome, including the panel's row, menu and lists,
   has no page target; a comment from there addresses the whole page.

   Each feature derives its answer from that target: the obligation view finds the
   obligation source or the group it stands at alone; `c` and `e` use its semantic
   target; walks use its position in page order. An open obligation represented by its
   card still wears its ring and takes its digits. At an element represented by its own
   thread, `c` continues the thread, `r` settles it, and `m` and `t` step from the target.
   A thread's view stands at the thread's target but is in the question the thread asks
   now, where it asks one (`questionAsked`): that question wears the ring, takes the
   digits and is the walk's stop the user is on, from anywhere in the view.

   Current location does not imply arrival at the target. The floating panel shows a
   thread or obligation beside the page (`declareSide`'s `beside`). Features that follow
   an arrival, such as the margin card and its folded pins, use `arrivalOf`, which
   excludes those presentations. Chrome is appended after the page, so measuring its
   DOM position would incorrectly place the user after every obligation and thread.

   `currentLocationOrigin` reads focus, then the caret (dom/native-selection.js,
   `userCaret`), then the page place the floating panel holds while the user stands in it
   (`holdPagePlace`), returning null when none identifies a page location. A selected
   tab starts a walk inside its controlled panel without changing comment targets.

   Every walk (`t`, `m`, a tally's Next On Me) pages through its stops by one rule, read
   from one origin (`walkOrigin`): the node the user's place was read from, the place
   it stands for, and whether that is a current location. The user is on a stop while
   their current location is in the stop's destination, where the walk's own arrival
   puts them: an obligation's place or a presentation of it, a thread's view. A press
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
import { answers, cycledRow } from "../dom/keyboard/bindings.js";
import { MODIFIER_KEYS } from "../dom/control-selectors.js";
import { scrollChoices, scrollsFor } from "../dom/scrolling.js";
import { userCaret } from "../dom/native-selection.js";
import { focused, onCurrentLocation } from "../dom/focus.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { Atom } from "/vendor/effect-ui.js";
import { onLetGo } from "../dom/focus-layers.js";
import { onUserInput } from "../dom/focus-targets.js";
import { announce } from "../transport/notifications.js";
import { beginWalk, walkPositionLabel } from "./walk-position.js";
import type { WalkPosition } from "./walk-position.js";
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
import { keptEach } from "../state/kept.js";
import {
  obligationPlace,
  obligationsByRegion,
  readObligations,
} from "./obligations/place.js";
import { ON_CARD } from "./obligations/view-elements.js";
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
import { pageReadingBlock, seenWhereRead } from "../readings/reading-place.js";
import { inChrome } from "../base/ui-marks.js";
import type { ObligationRecord } from "../state/semantic-application.js";
import type { WorkingPlace } from "../base/held-place.js";
import type { Step } from "../dom/keyboard/bindings.js";

// Each side's reading, and whether it shows its target beside the page.
const sides: Map<(node: Element) => Element | null, boolean> = new Map();

// A presentation owner's reading of the source target one of its nodes shows, or null.
// A side is asked of the node the user is on, inside any shadow tree it is in, so
// each climbs across shadow roots to its own surface. A side `beside` the page, as the
// floating panel is, shows its target away from it: the user’s current target is that page target
// but has not arrived at it (`arrivalOf`).
export function declareSide(
  bridge: (node: Element) => Element | null,
  { beside = false } = {},
) {
  sides.set(bridge, beside);
  return () => sides.delete(bridge);
}

// The innermost obligation whose source, or whose own place, is or holds `node`: the
// group the author declares round a widget, or the element a to-do is on. A group
// holding several sources cannot identify one of them on its own, so only a source
// stands for such an obligation (`obligationPlace`). Obligations nest, as a question
// inside a proposal's new text does, so the nearest place holding the node names the
// obligation rather than the kind of place: in the inner question's group the user is
// on that question, not on the proposal whose source holds it. Of two standing at one
// place, the first the inventory lists names it. `items` may be a selection, such as
// those waiting on the user, placed as the whole `inventory` places them. Only the
// obligations whose place names one of the node's ancestors are placed
// (`namedPlaces`), so a keystroke, which asks this many times, costs the node's depth
// rather than the inventory. The names are read once per list, so that holds for a
// list the state keeps, such as the inventory, and not for one built for the call.
export function obligationHolding<T extends ObligationRecord>(
  items: readonly T[],
  node: Node | null,
  inventory: readonly ObligationRecord[] = items,
) {
  if (!node) return null;
  const names = namedPlaces(items);
  const near = new Map<T, number>();
  for (let at = node as Node | null; at; at = composedParentNode(at)) {
    if (!isElement(at) || !at.id) continue;
    for (const [order, item] of names.get(at.id) || []) near.set(item, order);
  }
  const holds = (element: Element | null) => element && under(node, element);
  let held: { item: T; at: Element } | null = null;
  for (const [item] of [...near].sort((a, b) => a[1] - b[1])) {
    const { source, node: target } = obligationPlace(item, inventory);
    const at = holds(source) ? source : holds(target) ? target : null;
    if (at && (!held || (at !== held.at && under(at, held.at)))) held = { item, at };
  }
  return held?.item ?? null;
}

// The obligations of a list that could stand at an element, by the ids that name their
// places (`obligationPlace`): the id of a widget's source and of its context. Each id
// keeps the list's order. Read from the records alone, once per list (state/kept.js), so it
// holds however the document changes; an id finds candidates, and placing each says
// whether it stands there.
const placeNames = keptEach((items: readonly ObligationRecord[]) => {
  const names = new Map<string, [number, ObligationRecord][]>();
  const add = (name: string, order: number, item: ObligationRecord) => {
    const listed = names.get(name);
    if (!listed) names.set(name, [[order, item]]);
    else if (listed.at(-1)?.[1] !== item) listed.push([order, item]);
  };
  items.forEach((item, order) => {
    const { source } = item;
    if (source.kind === "widget") {
      add(source.id, order, item);
      if (item.prompt.target) add(item.prompt.target, order, item);
    }
  });
  return names;
});
const namedPlaces = <T extends ObligationRecord>(
  items: readonly T[],
): Map<string, [number, T][]> => placeNames(items) as Map<string, [number, T][]>;

// The ids an obligation's place can stand at, kept for the page and moving only as the
// obligations do, so a reading tells a node no obligation can hold, which has no such id
// on its path, without reading the obligations themselves.
const placeIds = Atom.make(
  (get) => new Set(namedPlaces(readObligations(get).all).keys()),
).pipe(Atom.keepAlive);
const mayHold = (get: AtomRead, node: Node | null | undefined) => {
  const ids = get(placeIds);
  for (let at = node ?? null; at; at = composedParentNode(at))
    if (isElement(at) && at.id && ids.has(at.id)) return true;
  return false;
};
// Whether an obligation holds `node`, reading the obligations only where one may.
const holding = (get: AtomRead, node: Node | null | undefined) =>
  mayHold(get, node) &&
  Boolean(obligationHolding(readObligations(get).all, node ?? null));
export const placeOf = (get: AtomRead, node: Node | null | undefined) =>
  placeFrom(get, node, new Set(), true);
// Where the user has arrived on the page: where they are, unless a side beside the
// page shows the node, which arrives nowhere.
export const arrivalOf = (get: AtomRead, node: Node | null | undefined) =>
  placeFrom(get, node, new Set(), false);
// The obligation, answered or not, holding the place `node` stands for, read from the
// inventory the state publishes, which keeps its identity between readings, so the
// lookup costs the node's depth (`obligationHolding`). DOM containment says where the
// node is; it never decides whether the obligation belongs to that inventory.
export const obligationAt = (get: AtomRead, node: Node | null | undefined) => {
  const place = placeOf(get, node);
  return mayHold(get, place)
    ? obligationHolding(readObligations(get).all, place)
    : null;
};

// The obligation, answered or not, the user at `node` is in: the question a thread's view
// asks them (`questionAsked`), else the one holding the place the node stands for
// (`obligationAt`). The location ring and the digits read it.
export const obligationIn = (get: AtomRead, node: Node | null | undefined) =>
  questionAsked(get, node) ?? obligationAt(get, node);

// The question a thread asks the user at `node`, where `node` is in a view of the thread
// outside any obligation drawn there: the first still open of those drawn in the agent's
// latest message in it. A thread and the question it asks are one target, as an
// obligation and the thread about it are, and the question comes before the obligation
// the thread is about: it is what the thread asks of the user now, drawn where they are
// reading, while the obligation stands on the page, where they answer it. A message
// asking several moves the user on to the next one still open as they answer, as a form
// does. Once none is open the thread asks nothing, and the view stands for the
// obligation it is about again, whose ring shows the user where the next digit goes, so
// a digit there never revises an answer given in the thread; Tab and a click reach the
// question for that. The thread asks what its newest agent message asks: a question an
// older message left open stays in On Me, where `m` reaches it.
export function questionAsked(get: AtomRead, node: Node | null | undefined) {
  const view = closestAcross(node ?? null, THREAD);
  if (!view) return null;
  const whole = wholeThread(view);
  const all = readObligations(get).all;
  const held = obligationHolding(all, node ?? null);
  if (held && under(obligationPlace(held, all).source, whole)) return null;
  const thread = threadNamed(drawnThreadId(view) ?? "", get(threadStateAtom));
  const latest = thread?.msgs.findLast((message) => message.author === "agent");
  const asked =
    (latest && thread?.obligations.filter((item) => item.message === latest.id)) || [];
  const drawn = byRenderedOrder(
    obligationsByRegion([whole], asked).get(whole) ?? [],
    (item) => obligationPlace(item, all).source,
  );
  return drawn.find((item) => item.state !== "done") ?? null;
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
  // An obligation is the user's current action wherever it is rendered. A source-linked
  // presentation may otherwise stand in authored flow as well as fixed chrome.
  if (holding(get, at)) return at;
  for (const [side, beside] of sides) {
    const place = side(at);
    if (place && beside && !countBeside) return null;
    if (place)
      return inChrome(place) && !holding(get, place)
        ? placeFrom(get, place, visited, countBeside)
        : place;
  }
  return inChrome(at) ? null : at;
}

// The panel's views of one thread or one obligation, where a user stands even when the
// thread or obligation has no place on the page.
const PLACELESS = `${THREAD}, ${ON_CARD}`;

// The page place a surface beside the page holds while the user stands in it, as the
// floating panel holds where they stepped in from (`readPlace`, history.js). It is still
// their place on the page, so `z` aligns it and a walk pressed there starts on it.
let heldPlace: () => WorkingPlace | null = () => null;
export function holdPagePlace(read: typeof heldPlace) {
  heldPlace = read;
}
export const heldPagePlace = () => heldPlace()?.focus?.deref() ?? null;

export type WalkOrigin = {
  node: Element | null;
  place: Element | null;
  kind: "at" | "view" | "enter" | "current-location";
  thread?: string | null;
};

let cursor: WalkCursor<unknown, WeakRef<Element>, WeakRef<Element>> = IDLE;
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
// A selected tab enters its panel instead of being on an obligation it may hold. Each
// names the element it was read from, `node`, which is in a thread's view where the
// user is in that thread; `place` is null for a thread with no place on the page.
export function currentLocationOrigin(): WalkOrigin | null {
  for (const [node, place] of locations()) {
    // A thread or an obligation with no page place, such as a general thread open in the
    // panel or a to-do on the whole page on its On card, is still where a user in it is.
    if (place?.isConnected || closestAcross(node, PLACELESS)) {
      const tab = place?.closest('[role="tab"][aria-selected="true"]');
      const panel = tab?.ariaControlsElements?.[0];
      return panel
        ? { node, place: panel, kind: "enter" }
        : { node, place, kind: "current-location" };
    }
  }
  return null;
}

// Each node the user's place can be read from, nearest first, with the place it stands
// for. The focused node comes first, unless focus rests on the body. The caret comes
// next (`userCaret`), since a selection names where a reader is as surely as focus does,
// unless inert content holds it, as a card Escape put away holds its reply's caret while
// it fades: the user has left it, and a walk from there would find them still on it.
// Last comes the place the panel's hold read as the user stepped in, since what showed
// it then, such as a margin card, may be put away by the step.
function* locations(): Generator<[Element, Element | null]> {
  const at = focused(readAtom);
  const caret = userCaret()?.element;
  for (const node of [
    at === document.body ? null : at,
    caret && !excludedByInert(caret) ? caret : null,
  ])
    if (node) yield [node, placeOf(readAtom, node)];
  const held = heldPlace();
  const node = held?.focus?.deref();
  if (held && node) yield [node, held.place?.deref() ?? null];
}

// DOM adapter for the pure walk-cursor state machine (records/walk-cursor.js): translates
// let-go, focus changes and user inputs into cursor transitions.
onLetGo((node) => {
  const place = placeOf(readAtom, node);
  const thread = drawnThreadId(closestAcross(node, THREAD));
  if (place) {
    cursor = onLetGoEvent(
      cursor,
      seenAhead(place)
        ? {
            kind: "placed",
            node: new WeakRef(node),
            place: new WeakRef(place),
            thread,
          }
        : { kind: "clear" },
    );
  } else if (thread) {
    cursor = onLetGoEvent(cursor, {
      kind: "placeless",
      thread,
      scrollChoice: scrollChoices(),
    });
  } else {
    cursor = onLetGoEvent(cursor, {
      kind: inChrome(node) ? "chrome" : "clear",
    });
  }
});
onCurrentLocation((node) => {
  const hasTarget = Boolean(
    node && (placeOf(readAtom, node) || closestAcross(node, PLACELESS)),
  );
  cursor = onLocationEvent(cursor, hasTarget);
});
const LEAVING = new Set(["pointerdown", "wheel", "touchstart"]);
onUserInput((event) => {
  const isKeydown = event instanceof KeyboardEvent && event.type === "keydown";
  const modifier = isKeydown && MODIFIER_KEYS.includes(event.key);
  const keepsWalk =
    isKeydown &&
    cursor.tag === "stepping" &&
    cursor.chaining &&
    flightHandle?.token === cursor.token &&
    flightHandle.keys.some((key) => answers(key, event))
      ? cursor.walk
      : null;
  cursor = onInputEvent(cursor, {
    leavingPage: LEAVING.has(event.type) && !inChrome(eventSource(event)),
    scrollKey: scrollsFor(event),
    modifier,
    keepsWalk,
  });
  if (cursor.tag !== "stepping" || !cursor.chaining) flightHandle = null;
});

// Where a walk starts: the user's current location, else what they let go of while they
// still see it (or before they choose a scroll for a placeless thread), else what the
// viewport shows, each read where the glides under way leave it
// (readings/scroll-containers.js, `seenAhead`; readings/reading-place.js,
// `readingBlock`). Only a current location can be on a stop; the others are `at` one,
// and the viewport's is a `view`.
export function walkOrigin(): WalkOrigin {
  const here = currentLocationOrigin();
  if (here) return here;
  const parked = readParked(cursor, {
    isPlaceVisible: (ref) => {
      const place = ref.deref();
      return Boolean(place?.isConnected && seenAhead(place));
    },
    currentScrollChoice: scrollChoices(),
  });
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
    read: () => WalkPosition | null;
    about?: string | null;
    qualifier?: string;
  };
  onLanded?: (closeLeft: readonly K[]) => void;
}): Promise<boolean> {
  const byKey = new Map(stops.map((stop) => [identity(stop), stop]));
  const stopKeys = [...byKey.keys()];
  const baseState =
    origin && cursor.tag === "stepping" && cursor.chaining
      ? { ...cursor, chaining: false }
      : cursor;
  const { state, outcome } = beginStep<K, WeakRef<Element>, WeakRef<Element>>(
    baseState as WalkCursor<K, WeakRef<Element>, WeakRef<Element>>,
    {
      walk,
      dir,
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
  cursor = state;
  if (outcome.kind === "empty") {
    if (cursor.tag !== "stepping" || !cursor.chaining) flightHandle = null;
    return Promise.resolve(false);
  }
  const report = (stop: T) => {
    announce(
      beginWalk(walk, position.noun, position.read, {
        about: position.about ?? null,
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
    const settled = settleStep(cursor, outcome.token, arrived);
    cursor = settled.state;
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
// caller whose user is on an item steps off it with `cycledRow` instead; with no
// `here` the walk enters at the end it faces. An `enter` origin reaches its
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
  if (!here) return cycledRow(list, null, dir);
  if (kind === "enter") {
    const inside = list.filter((item) => {
      const place = placeOfItem(item);
      return place && renderedUnder(place, here);
    });
    if (inside.length) return cycledRow(inside, null, dir);
  }
  const reach = list.filter((item) => {
    const place = placeOfItem(item);
    if (!place) return dir > 0;
    return renderedUnder(here, place) || Math.sign(renderedOrder(here, place)) === -dir;
  });
  return (dir > 0 ? reach[0] : reach.at(-1)) ?? (dir > 0 ? list[0] : list.at(-1));
}

// The obligation holding the user's place, answered or not: where letting go lands, and
// the extent of what `c` counts as the element they are at.
export function heldObligation(get: AtomRead, node = focused(get)) {
  const all = readObligations(get).all;
  return obligationPlace(obligationHolding(all, placeOf(get, node)), all).node;
}
