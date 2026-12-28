/* The page's walks: `t` through the threads and drafts, `q` through what waits on the
   user, `h` through a comparison's changes. A walk is a value (`Walk`): its stops as an
   atom, how to tell which one the user is on, and how to arrive at one. `Walks` steps
   any of them.

   A press starts from one origin, whichever walk it is (`walkOrigin`): the user's current
   location, which is focus, then the caret, then the page place the floating panel holds
   while the user is in it (`pagePlace`); else what they let go of while they still see it
   (`parked`); else what the window shows. From a stop, or a seat that is a stop no
   longer (`seats`), the press steps to the next stop in the walk's order, round either
   end, but returns first to a stop let go of. From anywhere else it arrives at the stop
   at the user's place, else at the nearest one in its direction (`stepFrom`).

   An act that puts away the stop the user is on, as Resolve does a thread, goes on to
   the walk's next stop as its key would (`onward`), whichever walk stands and wherever
   the stop is drawn. A walk stands once its key or a pip has stepped it, or a row of its
   list in the panel has been opened (`join`). With no walk standing the act leaves the
   page where it is, so the strip of pips tells the user which it will be. An answered
   question still stands before the user to read or revise, so answering goes nowhere.

   Focus can't say two things, and each is an atom that only `Walks` writes:
   - `flight`: the stop an arrival is on its way to, and those its chain of steps has
     left. A repeat of the walk's keys goes on from it, and any other input ends the
     arrival, as it ends the intent the arrival lands under, except for a walk a control
     steps, whose press is an input like any other. A newer step of any walk takes the
     arrival's place.
   - `parked`: what the user last let go of. It stands until they arrive somewhere, or
     press, wheel or touch the page, so Escape and the walk again return to the stop
     they left. A thread with no place on the page is kept until the user scrolls. */
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  Exit,
  FiberHandle,
  Layer,
  ListNavigation,
  Scheduler,
} from "/vendor/effect-ui.js";
import { syncScheduler } from "../base/effect-runtime.js";
import { pressOf } from "../base/field-keys.js";
import type { WorkingPlace } from "../base/held-place.js";
import { eventSource } from "../base/pointer.js";
import {
  createStateAtom,
  eventInvalidation,
  invalidate,
  invalidation,
  readAtom,
  type AtomRead,
} from "../base/state-atom.js";
import { inChrome } from "../base/ui-marks.js";
import { watchScrollEnds } from "../dom/arrivals.js";
import { MODIFIER_KEYS } from "../dom/control-selectors.js";
import { onLetGo } from "../dom/focus-layers.js";
import { focused, onCurrentLocation } from "../dom/focus.js";
import { seenAtRest } from "../dom/geometry.js";
import { answers, type Step } from "../dom/keyboard/bindings.js";
import { selectionAtom, userCaret } from "../dom/native-selection.js";
import { scrollChoices } from "../dom/scrolling.js";
import { onUserInput } from "../dom/user-inputs.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { selectedPanel } from "../lib/controls.js";
import { registered } from "../lib/effect-helpers.js";
import { inlineText, type Inline } from "../lib/inline.js";
import {
  closestAcross,
  excludedByInert,
  renderedOrder,
  renderedUnder,
} from "../lib/shadow-tree.js";
import { excerptWords } from "../lib/words.js";
import { pageReadingBlock, seenWhereRead } from "../readings/reading-place.js";
import { Notifications, type FieldPress } from "../transport/notifications.js";
import { placeOf, questionIn } from "./current-target.js";
import { QUESTION_CARD } from "./questions/view-elements.js";
import { LISTED_NAME } from "./thread/messages.js";
import { drawnThreadId, THREAD } from "./thread/selectors.js";
import { CLICKABLE_PIPS_AT_MOST, type StopMark } from "./walk-pips.js";
import {
  beginWalk,
  restWalk,
  walkPosition,
  walkPositionLabel,
  type Onward,
  type WalkPosition,
} from "./walk-position.js";

// ---------- where a walk starts ----------

/** Where a walk starts: the node the user's place was read from, the page place it
 *  stands for, and what kind of place that is. "current-location" can be on a stop;
 *  "at" is a place let go of; "view" is what the window shows; and "enter" is a region
 *  the walk starts inside, from either end, as a selected tab's panel is. `thread` names
 *  the thread there, and `question` the question a place let go of was at. */
export type WalkOrigin = Readonly<{
  node: Element | null;
  place: Element | null;
  kind: "current-location" | "at" | "view" | "enter";
  thread?: string | null;
  question?: string | null;
}>;

/** The page place the floating panel holds while the user stands in it, with whether
 *  they do. panel/page-place.ts alone writes it. */
export const pagePlace = createStateAtom<Readonly<{
  held: WorkingPlace;
  stands: (get: AtomRead) => boolean;
}> | null>(null);
const heldPlace = (get: AtomRead) => {
  const place = get(pagePlace.atom);
  return place?.stands(get) ? place.held : null;
};
export const heldPagePlace = (get: AtomRead) => heldPlace(get)?.focus?.deref() ?? null;

// The panel's views of one thread or one question, where a user stands even when the
// thread or question has no place on the page.
const PLACELESS = `${THREAD}, ${QUESTION_CARD}`;
const threadOf = (node: Element | null) => drawnThreadId(closestAcross(node, THREAD));

// Where a walk measures from at `node`: in a thread, what the thread is about, since
// `placeOf` answers a question drawn there with the question.
const walkPlace = (get: AtomRead, node: Element) =>
  placeOf(get, closestAcross(node, THREAD) ?? node);

/** A current location at `node`, standing for `place`, in the thread drawn around it. */
export const locationAt = (
  node: Element,
  place: Element | null = node,
): WalkOrigin => ({
  node,
  place,
  kind: "current-location",
  thread: threadOf(node),
});

// Each node the user's place can be read from, nearest first. A caret in Leaf's chrome
// or in inert content is one the user has left: a send leaves the caret in a card's
// reply for a moment after Escape has moved focus out. The panel's hold keeps its node
// weakly, so the thread comes from the id read with it once a card put away is gone.
function* locations(get: AtomRead): Generator<
  Pick<WalkOrigin, "node" | "place"> & {
    thread: string | null;
  }
> {
  const at = focused(get);
  get(selectionAtom);
  const caret = userCaret()?.element;
  for (const node of [
    at === document.body ? null : at,
    caret && !inChrome(caret) && !excludedByInert(caret) ? caret : null,
  ])
    if (node) yield { node, place: walkPlace(get, node), thread: threadOf(node) };
  const held = heldPlace(get);
  if (!held) return;
  const node = held.focus?.deref() ?? null;
  yield {
    node,
    place: held.place?.deref() ?? null,
    thread: threadOf(node) ?? held.thread?.id ?? null,
  };
}

/** The user's current location, or null where nothing names one on the page. */
function currentLocationOrigin(get: AtomRead = readAtom): WalkOrigin | null {
  for (const { node, place, thread } of locations(get)) {
    if (!place?.isConnected && !closestAcross(node, PLACELESS)) continue;
    const panel = selectedPanel(place);
    return panel
      ? { node, place: panel, kind: "enter" }
      : { node, place, kind: "current-location", thread };
  }
  return null;
}

type Parked = Readonly<{
  node: WeakRef<Element>;
  // Null for a thread with no place on the page, which `scrolls`, the scrolls chosen by
  // then, keeps instead.
  place: WeakRef<Element> | null;
  scrolls: number;
  thread: string | null;
  question: string | null;
}>;
type Flight = Readonly<{ walk: Walk; key: string; left: readonly (string | null)[] }>;
const parked = createStateAtom<Parked | null>(null);
const flight = createStateAtom<Flight | null>(null);

// What letting go of `node` parks the user at, null where that is nowhere, or undefined
// from the chrome around the page, which leaves them parked where they were. A
// question drawn in a thread is kept by its id with the thread's place, since closing
// the thread's view can take the question away.
function parkingAt(get: AtomRead, node: Element): Parked | null | undefined {
  const thread = threadOf(node);
  const asked = thread && questionIn(get, node);
  const question = asked && asked.thread === thread ? asked.id : null;
  const place = walkPlace(get, node);
  if (place ? !seenAtRest(place) : !thread)
    return !place && inChrome(node) ? undefined : null;
  return {
    node: new WeakRef(node),
    place: place && new WeakRef(place),
    scrolls: scrollChoices(),
    thread,
    question,
  };
}

const scrollSettled = invalidation();
const resized = eventInvalidation(window, "resize");

// What the user is parked at, while they still see it.
function parkedOrigin(get: AtomRead): WalkOrigin | null {
  const at = get(parked.atom);
  if (!at) return null;
  get(scrollSettled);
  get(resized);
  const { thread, question } = at;
  if (at.place) {
    const place = at.place.deref();
    if (!place?.isConnected || !seenAtRest(place)) return null;
    const node = at.node.deref();
    return {
      node: node?.isConnected ? node : place,
      place,
      kind: "at",
      thread,
      question,
    };
  }
  if (at.scrolls !== scrollChoices()) return null;
  const block = pageReadingBlock();
  return { node: block, place: block, kind: "at", thread, question };
}

/** Where a walk pressed now starts. */
export function walkOrigin(): WalkOrigin {
  const at = currentLocationOrigin() ?? parkedOrigin(readAtom);
  if (at) return at;
  const block = pageReadingBlock();
  return { node: block, place: block, kind: "view" };
}

/** Whether a walk's arrival is on its way. */
export const stepping = () => flight.peek() !== null;

/** The item of `list`, which is in page order with its unplaced items last, that a step
 *  in direction `dir` reaches from a place that is on none of them. An item whose place
 *  holds the user's is where they are, so it is the nearest either way; an unplaced one
 *  is ahead of every place; and past the last the step comes round. `at` is an item the
 *  caller finds the user at by a reading of its own.
 *
 *  From what the window shows, the first item the user sees ahead of the block they read
 *  is where they are, since a stop needn't hold words: a figure, or a question of
 *  options alone. */
export function stepFrom<T>(
  list: readonly T[],
  { place: here, kind }: Pick<WalkOrigin, "place" | "kind">,
  dir: Step,
  placeOfItem: (item: T) => Element | null,
  at: T | null = null,
) {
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

// ---------- a walk ----------

/** A stop of a walk: the key that names it as the page changes, its place on the page if
 *  it has one, its mark, and what it is called. */
export type Stop = Readonly<{
  key: string;
  place: Element | null;
  mark: StopMark;
  name: (get: AtomRead) => Inline;
}>;
export type Walk<S extends Stop = Stop> = Readonly<{
  id: "thread" | "question" | "change";
  /** The keys that step it, which go on from a stop still being arrived at. A walk with
   *  none is stepped by a control, whose every press goes on from there. */
  keys: readonly string[];
  /** What the panel's field offers beside its pips. */
  press: FieldPress | null;
  stops: Atom.Atom<readonly S[]>;
  /** The stops among the places that were stops or may be again, in the walk's order,
   *  where a step goes on from those too. */
  seats?: Atom.Atom<readonly S[]>;
  /** What its position calls a stop, null for a mixed list, and what it says after the
   *  count. */
  names: (get: AtomRead) => { noun: string | null; qualifier: string };
  /** The stop or seat the user is on, or let go of, by its key. */
  on(get: AtomRead, at: WalkOrigin | null): string | null;
  /** The stop at a place that is on none, where the walk has a reading of its own. */
  near?(at: WalkOrigin): string | null;
  /** Whether its position stands while the user is on none of its stops. */
  stands?(get: AtomRead, at: WalkOrigin | null): boolean;
  /** Whether the user arrived. */
  arrive(stop: S): Effect.Effect<boolean>;
  /** Hears that they did, with the keys of the stops their chain of steps left, null for
   *  a start on none. */
  landed?(stop: S, left: readonly (string | null)[]): void;
}>;

// Whether the walk's pips stay while the user is on no stop, having let go of one and
// being at nothing else.
function holds(get: AtomRead) {
  const here = focused(get);
  return (!here || here === document.body) && parkedOrigin(get) !== null;
}

/** Where `walk` stands, or null where it doesn't: at the stop the user is on, or, once
 *  they have left one, at the stop they are on the way to. */
export function positionOf(walk: Walk, get: AtomRead): WalkPosition | null {
  const stops = get(walk.stops);
  if (!stops.length) return null;
  const at = currentLocationOrigin(get);
  const under = get(flight.atom);
  const on = walk.on(get, at) ?? (under?.walk === walk ? under.key : null);
  if (on === null && !walk.stands?.(get, at) && !holds(get)) return null;
  const labelled = stops.length <= CLICKABLE_PIPS_AT_MOST;
  return {
    target: stops.find((stop) => stop.key === on)?.key ?? null,
    position: stops.findIndex((stop) => stop.key === on) + 1,
    total: stops.length,
    ...walk.names(get),
    marks: stops.map(({ mark, name }) => {
      const label = labelled && name(get);
      return label ? { ...mark, label } : mark;
    }),
    destination: (index) => stops[index]!.key,
  };
}

/** Whether a press of `walk` takes the user anywhere: to a stop where they are on none,
 *  else to another. */
export function walkLeads(walk: Pick<Walk, "stops" | "on">, get: AtomRead) {
  const stops = get(walk.stops);
  return stops.length === 1
    ? walk.on(get, currentLocationOrigin(get)) !== stops[0]!.key
    : stops.length > 1;
}

type WalksService = Readonly<{
  /** Steps `walk` from `from`, an origin or a stop's key, or from where the user is, and
   *  answers whether they arrived. */
  step: (
    walk: Walk,
    dir: Step,
    from?: WalkOrigin | { stop: string },
  ) => Promise<boolean>;
  /** Begins `walk` where the user has arrived at its stop `key`, or at whichever it has
   *  there, by another way, such as a row of the walk's list in the panel, and answers
   *  whether they are on that stop. */
  join: (walk: Walk, key?: string) => boolean;
  /** Where the walk standing goes on to from the stop or seat the user is on, for an act
   *  that puts it away to land by. Nowhere where they are on none, where the act leaves
   *  the stop as it was, as resolving a thread about a question still to answer does, or
   *  where no other stop is left. */
  onward: Onward;
  /** Has the panel's field show `walk` while no other applies, until the returned stop. */
  rest: (walk: Walk) => () => void;
}>;
export class Walks extends Context.Service<Walks, WalksService>()("leaf/Walks") {
  static readonly layer = Layer.effect(
    Walks,
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const read: AtomRead = (atom) => registry.get(atom);
      const notifications = yield* Notifications;
      const arrival = yield* FiberHandle.make<boolean>();
      const run = yield* FiberHandle.runtime(arrival)();

      yield* registered(() => watchScrollEnds(() => invalidate(scrollSettled)));
      yield* registered(() =>
        onLetGo((node) => {
          const at = parkingAt(read, node);
          if (at !== undefined) parked.set(at);
        }),
      );
      yield* registered(() =>
        onCurrentLocation((node) => {
          if (
            !read(flight.atom) &&
            node &&
            (placeOf(read, node) || closestAcross(node, PLACELESS))
          )
            parked.set(null);
        }),
      );
      yield* registered(() =>
        onUserInput((event) => {
          if (
            ["pointerdown", "wheel", "touchstart"].includes(event.type) &&
            !inChrome(eventSource(event))
          )
            parked.set(null);
          const walking = read(flight.atom);
          if (!walking?.walk.keys.length) return;
          const goesOn =
            event instanceof KeyboardEvent &&
            event.type === "keydown" &&
            (MODIFIER_KEYS.includes(event.key) ||
              walking.walk.keys.some((key) => answers(key, pressOf(event))));
          if (!goesOn) run(Effect.succeed(false));
        }),
      );

      // The seats a step from `key` passes in turn, round either end to `key` itself.
      const roundFrom = (walk: Walk, key: string | null, dir: Step) => {
        const seats = read(walk.seats ?? walk.stops);
        const index = seats.findIndex((seat) => seat.key === key);
        if (index < 0) return [];
        const from = dir > 0 ? index + 1 : index;
        const round = [...seats.slice(from), ...seats.slice(0, from)];
        return dir > 0 ? round : round.reverse();
      };
      const onwardIn =
        (walk: Walk): Onward =>
        () => {
          const key = walk.on(read, currentLocationOrigin(read));
          if (key === null) return () => null;
          const was = read(walk.stops).find((stop) => stop.key === key);
          const ahead = roundFrom(walk, key, 1).map((seat) => seat.key);
          const mayGo = retainUserIntent();
          return () => {
            const stops = new Map(read(walk.stops).map((stop) => [stop.key, stop]));
            // A resolved thread keeps its stop while it holds a draft, marked settled.
            if (was && stops.get(key)?.mark.mark === was.mark.mark) return null;
            stops.delete(key);
            const next = ahead.map((at) => stops.get(at)).find((stop) => stop);
            return next
              ? { go: () => mayGo() && go(walk, next, "act"), press: walk.press }
              : null;
          };
        };
      const facts = (walk: Walk) => ({
        press: walk.press,
        onward: onwardIn(walk),
        jump: (index: number) => {
          const stop = read(walk.stops)[index];
          return stop ? go(walk, stop) : Promise.resolve(false);
        },
      });
      const begin = (walk: Walk) =>
        beginWalk(walk.id, (get) => positionOf(walk, get), facts(walk));

      // The words name the stop, which the pips show only to a user who sees them. A step
      // an act took leaves the act's own notice, as "Resolved …", in the panel's seat,
      // which beginning the walk again would take.
      function report(walk: Walk, stop: Stop, after: "press" | "act") {
        const stops = read(walk.stops);
        const { noun, qualifier } = walk.names(read);
        const index = stops.findIndex(({ key }) => key === stop.key);
        const at =
          (after === "act" ? walkPosition(read)?.text : begin(walk)) ??
          walkPositionLabel(noun, index + 1, stops.length, qualifier);
        const name = excerptWords(inlineText(stop.name(read)), LISTED_NAME);
        // A stop that left the walk as the user reached it has no place to say.
        if (index < 0) notifications.announce(name);
        else notifications.announce(name && name !== noun ? `${at}, ${name}` : at);
      }
      function land(
        walk: Walk,
        stop: Stop,
        left: Flight["left"] = [],
        after: "press" | "act" = "press",
      ) {
        parked.set(null);
        walk.landed?.(stop, left);
        report(walk, stop, after);
      }

      // An arrival starts in the press's own task, and takes the place of the one under
      // way, whose end leaves the newer flight standing.
      function go(
        walk: Walk,
        stop: Stop,
        after: "press" | "act" = "press",
      ): Promise<boolean> {
        const under = read(flight.atom);
        const left =
          under?.walk === walk
            ? [...under.left, under.key]
            : [walk.on(read, currentLocationOrigin(read))];
        const own: Flight = { walk, key: stop.key, left };
        flight.set(own);
        return new Promise((resolve) => {
          run(
            walk.arrive(stop).pipe(
              Effect.onExit((exit) =>
                Effect.sync(() => {
                  if (read(flight.atom) === own) flight.set(null);
                  if (Exit.isSuccess(exit) && exit.value) land(walk, stop, left, after);
                }),
              ),
              Effect.tapCause((cause) =>
                Effect.logError(`The ${walk.id} walk couldn't arrive`, cause),
              ),
            ),
          ).addObserver((exit) => resolve(Exit.isSuccess(exit) && exit.value));
        });
      }

      return Walks.of({
        step(walk, dir, from) {
          const stops = read(walk.stops);
          const waiting = new Set(stops);
          const neighbour = (key: string | null) =>
            roundFrom(walk, key, dir).find((seat) => waiting.has(seat)) ?? null;
          const pending = read(flight.atom);
          const ahead = pending?.walk === walk ? neighbour(pending.key) : null;
          if (ahead) return go(walk, ahead);
          if (from && "stop" in from) {
            const next = neighbour(from.stop);
            return next ? go(walk, next) : Promise.resolve(false);
          }
          const at = from ?? walkOrigin();
          const on = walk.on(read, at);
          const near = walk.near?.(at) ?? (at.kind === "at" ? on : null);
          const stop = stops.find(({ key }) => key === near) ?? null;
          const next =
            (at.kind === "at" ? stop : null) ??
            neighbour(on) ??
            stepFrom(stops, at, dir, ({ place }) => place, stop);
          return next ? go(walk, next) : Promise.resolve(false);
        },
        join(walk, key) {
          const target = positionOf(walk, read)?.target ?? null;
          const stop = read(walk.stops).find((one) => one.key === target);
          if (!stop || (key ?? target) !== target) return false;
          land(walk, stop);
          return true;
        },
        onward: () => walkPosition(read)?.onward?.() ?? (() => null),
        rest: (walk) => restWalk(walk.id, (get) => positionOf(walk, get), facts(walk)),
      });
    }),
    // An arrival ends in the task its wait does, as travel's does
    // (features/anchor-travel.ts, `anchorTravelLayer`).
  ).pipe(Layer.provide(Layer.succeed(Scheduler.Scheduler, syncScheduler)));
}
