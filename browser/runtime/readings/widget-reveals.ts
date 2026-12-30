/* Asking a widget to show a place of its own.

   Travel to a place a widget names by a key (a thread's datum, a link to `#<id>:<key>`,
   another widget's `Navigate`) asks the widget to draw it first, since only the widget
   knows which of its states shows it: a file folded away, a line not yet highlighted, a
   checkpoint in a recording. Travel that lands on a widget still loading asks for the
   whole widget, with no key, and waits for it to draw, since nothing in a loading widget
   takes focus (host/widget-host.js).

   A question is a trip: a key and a number, so a second trip to one key, made once the
   reader has folded the place away again, is a new question, and an answer to an earlier
   trip ends no later one. A trip with no key is the seat's alone to answer, so the widget
   is never told of it. The trips to one widget live in the document's registry, in a
   member of `tripsAtom` keyed by the widget's identity and drawing (`widgetKey`). Travel
   writes a trip there with the promise of what it comes to (`askWidget`), and the
   widget's seat, which stands at the key for as long as its scope does
   (`widgetRevealLayer`), reads `TripsFamily` inside `WidgetHostLeaf` and shares the trip
   under way through `Leaf` once the widget stands drawn. How a widget reads it and
   answers, by what it reports, is the package contract's (extending-leaf.md, "Verbs,
   `state`, questions, and bound data"). Each member's own write takes every move, so one
   rule decides which trip a move ends and settles its promise (`moved`).

   A trip ends at the widget's answer, or for the whole widget as it stands drawn, at a
   newer trip to the widget, or as the widget fails or its seat closes; a widget whose
   code or data is still arriving hasn't answered yet. A widget that reads no trips, or
   that no seat stands for, shows what it shows, so the trip ends at once. There is no
   deadline, since travel itself ends as soon as the reader acts again
   (dom/user-intent.js). Travel goes on as the promise settles, a microtask that runs once
   the draw the answer came with has committed (readings/effect-root.js). */
import { Atom, AtomRegistry, Effect, Layer, UiAtom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { PAGE_OUTPUT_SCOPE } from "../state/page-source.js";
import { hasVisualPartReveal } from "../state/visual-parts.js";
import { widgetKey, type WidgetIdentity } from "../state/widget-output.js";
import type { LeafInvoke } from "./widget-primitives.js";

// A trip as the widget is told of it, to a place of its own; one with no key asks for
// the whole widget.
export type Trip = Readonly<{ id: number; key: string | null }>;

/** What a trip came to: the address the widget drew the place under, null where it has
 *  no such place, or undefined where it ended with no answer. */
export type Shown = string | null | undefined;

/** A widget as travel names it: its id in its scope, and the drawing a message's scope
 *  names. */
export type TravelledWidget = Pick<WidgetIdentity, "id" | "scope">;

type Settle = (shown: Shown) => void;

// The trips to one widget: the seat standing for it, how many trips it has been asked,
// and the one under way, with what settles its promise.
type Trips = Readonly<{
  seat: symbol | null;
  asked: number;
  trip: Trip | null;
  settle: Settle | null;
  invokes: readonly LeafInvoke[];
  shows: boolean;
}>;
type Press = Omit<LeafInvoke, "_tag" | "id">;
type Move = Readonly<
  | { seat: symbol }
  | { unseat: symbol }
  | { shows: boolean }
  | { ask: string | null; settle: Settle }
  | { invoke: Press }
  | { end: number; at?: Shown }
>;

const UNSEATED: Trips = {
  seat: null,
  asked: 0,
  trip: null,
  settle: null,
  invokes: [],
  shows: false,
};

// An end ends only the trip it names, with its answer. A new seat, the seat's closing
// and a new trip end the trip under way with none; a trip asked of a widget no seat
// stands for ends at once.
const moved = (trips: Trips, move: Move): Trips => {
  if ("shows" in move) {
    if (!trips.seat || trips.shows === move.shows) return trips;
    return { ...trips, shows: move.shows };
  }
  if ("invoke" in move) {
    if (!trips.seat) return trips;
    const asked = trips.asked + 1;
    const press: LeafInvoke = { _tag: "Invoke", id: asked, ...move.invoke };
    return { ...trips, asked, invokes: [...trips.invokes, press] };
  }
  if ("end" in move) {
    if (trips.trip?.id !== move.end)
      return { ...trips, invokes: trips.invokes.filter(({ id }) => id !== move.end) };
    trips.settle?.(move.at);
    return { ...trips, trip: null, settle: null };
  }
  if ("unseat" in move && trips.seat !== move.unseat) return trips;
  if ("ask" in move && !trips.seat) {
    move.settle(undefined);
    return trips;
  }
  trips.settle?.(undefined);
  if ("seat" in move) return { ...UNSEATED, asked: trips.asked, seat: move.seat };
  if ("unseat" in move) return { ...UNSEATED, asked: trips.asked };
  const asked = trips.asked + 1;
  return { ...trips, asked, trip: { id: asked, key: move.ask }, settle: move.settle };
};

const tripsAtom = Atom.family((_widget: string) => {
  const trips: Atom.Writable<Trips, Move> = Atom.writable(
    () => UNSEATED,
    (ctx, move) => ctx.setSelf(moved(ctx.get(trips), move)),
  );
  return trips;
});

export const TripsFamily = UiAtom.family(tripsAtom, { name: "leaf/Trips" });

/** Ask `widget` to draw the place `key` names, or with null to draw at all, and wait for
 *  what the trip comes to. */
export const askWidget = (
  widget: TravelledWidget,
  key: string | null,
): Promise<Shown> => {
  const { promise, resolve } = Promise.withResolvers<Shown>();
  documentRuntime.registry.set(tripsAtom(widgetKey(widget.scope, widget.id)), {
    ask: key,
    settle: resolve,
  });
  return promise;
};

/** Hand `widget` an invoker command its element took. */
export const invokeWidget = (widget: TravelledWidget, invoke: Press) =>
  documentRuntime.registry.set(tripsAtom(widgetKey(widget.scope, widget.id)), {
    invoke,
  });

/** What a seat provides: it stands at the trips made to `widget` for as long as the
 *  seat does. */
export const widgetRevealLayer = ({ id, scope }: TravelledWidget) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      if (!id) return;
      const registry = yield* AtomRegistry.AtomRegistry;
      const trips = tripsAtom(widgetKey(scope, id));
      const seat = Symbol(id);
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const unmount = registry.mount(trips);
          registry.set(trips, { seat });
          return unmount;
        }),
        (unmount) =>
          Effect.sync(() => {
            registry.set(trips, { unseat: seat });
            unmount();
          }),
      );
    }),
  );

/** Whether `widget` currently answers `Leaf` `Show` trips (reports `shown`). */
export const answersShows = (widget: TravelledWidget): boolean =>
  Boolean(
    widget.id &&
    documentRuntime.registry.get(tripsAtom(widgetKey(widget.scope, widget.id))).shows,
  );

/** Whether a visual part absent from `source`'s current state may still be drawn:
 *  through `Leaf` `Show`, synchronous `lfParts.reveal`, or `lfParts.find`. */
export const drawsAbsentParts = (source: Element): boolean =>
  hasVisualPartReveal(source) ||
  answersShows({ id: source.id, scope: PAGE_OUTPUT_SCOPE });

export const keyedTrip = (
  trip: Trip | null,
): trip is Readonly<{ id: number; key: string }> => typeof trip?.key === "string";
