/* Asking a widget to show a place of its own.

   Travel to a place a widget names by a key (a thread's datum, a link to
   `#<id>:<key>`, another widget's `Navigate`) asks the widget to draw it first, since
   only the widget knows which of its states shows it: a file folded away, a line not yet
   highlighted, a checkpoint in a recording.

   A question is a trip: a key and a number, so a second trip to one key, made once the
   reader has folded the place away again, is a new question, and an answer to an earlier
   trip ends no later one. The trips to one widget live in the document's registry, in a
   member of `tripsAtom` keyed by the widget's identity and drawing (`widgetKey`). Travel
   writes a trip there with the promise of what it comes to (`askWidget`), and the
   widget's seat, which stands at the key for as long as its scope does
   (`seatTripsLayer`), hosts one `WidgetReveal` that reads the member and shares the trip
   under way with the widget once the widget stands drawn. How a widget reads it and
   answers is the package contract's (extending-leaf.md, "Verbs, `state`, obligations,
   and bound data"): with what it draws now (`report`), or once with `Answered`. Each
   member's own write takes every move, so one rule decides which trip a move ends and
   settles its promise (`moved`).

   A trip ends at the widget's answer, at a newer trip to the widget, or as the widget
   fails or its seat closes; a widget whose code or data is still arriving hasn't
   answered yet. A widget that reads no trips, or that no seat stands for, shows what it
   shows, so the trip ends at once. There is no deadline, since travel itself ends as
   soon as the reader acts again (dom/user-intent.js). Travel goes on as the promise
   settles, a microtask that runs once the draw the answer came with has committed
   (readings/effect-root.js). */
import {
  Atom,
  AtomRegistry,
  Effect,
  Html,
  Layer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { widgetKey, type WidgetIdentity } from "../state/widget-output.js";

const Trip = Schema.Struct({ id: Schema.Number, key: Schema.String });
type Trip = typeof Trip.Type;
const Answer = Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) });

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
}>;
type Move = Readonly<
  | { seat: symbol }
  | { unseat: symbol }
  | { ask: string; settle: Settle }
  | { end: number; at: Shown }
>;

const UNSEATED: Trips = { seat: null, asked: 0, trip: null, settle: null };

// An end ends only the trip it names, with its answer. A new seat, the seat's closing
// and a new trip end the trip under way with none; a trip asked of a widget no seat
// stands for ends at once.
const moved = (trips: Trips, move: Move): Trips => {
  if ("end" in move) {
    if (trips.trip?.id !== move.end) return trips;
    trips.settle?.(move.at);
    return { ...trips, trip: null, settle: null };
  }
  if ("unseat" in move && trips.seat !== move.unseat) return trips;
  if ("ask" in move && !trips.seat) {
    move.settle(undefined);
    return trips;
  }
  trips.settle?.(undefined);
  if ("seat" in move) return { ...trips, seat: move.seat, trip: null, settle: null };
  if ("unseat" in move) return { ...trips, seat: null, trip: null, settle: null };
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

const TripsFamily = UiAtom.family(tripsAtom, { name: "leaf/Trips" });

/** Ask `widget` to draw the place `key` names, and wait for what the trip comes to. */
export const askWidget = (widget: TravelledWidget, key: string): Promise<Shown> => {
  const { promise, resolve } = Promise.withResolvers<Shown>();
  documentRuntime.registry.set(tripsAtom(widgetKey(widget.scope, widget.id)), {
    ask: key,
    settle: resolve,
  });
  return promise;
};

/** What a seat provides: it stands at the trips made to `widget` for as long as the
 *  seat does. */
export const seatTripsLayer = ({ id, scope }: TravelledWidget) =>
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

const RevealMessage = UiSchema.TaggedEnum({
  // The trip under way, where the widget stands, or what it reports moved.
  Moved: {},
  // The widget's answer to trip `id`: where it drew the place, or null where it has none.
  Answered: { id: Schema.Number, at: Schema.NullOr(Schema.String) },
});

/** Share provider each seat mounts around its widget, which tells the widget of the trip
 *  under way (the module header). `phase` is where the widget stands in its seat, and
 *  `widget` the key of its trips (`widgetKey`). */
export const WidgetReveal = Html.component({
  name: "leaf/WidgetReveal",
  props: Schema.Struct({
    phase: Schema.Literals(["loading", "settled", "failed"]),
    widget: Schema.String,
  }),
  model: Schema.Null,
  message: RevealMessage,
  shares: {
    value: ({ props, reads }) => (props.phase === "settled" ? reads.trips.trip : null),
    schema: Schema.NullOr(Trip),
    receives: ["Answered"],
    collects: {
      schema: Schema.NullOr(Answer),
      onChange: () => RevealMessage.Moved(),
    },
  },
  reads: {
    trips: {
      provider: TripsFamily,
      select: (_model, props) => props.widget,
      onChange: () => RevealMessage.Moved(),
    },
  },
}).make({
  init: () => null,
  onPropsChange: () => RevealMessage.Moved(),
  update: {
    Moved: ($) => {
      const { trip } = $.reads.trips;
      const { phase, widget } = $.props;
      if (!trip || phase === "loading") return $.model;
      const answer = $.collected.find((report) => report?.id === trip.id);
      return phase === "failed" || answer || $.collected.length === 0
        ? $.run(TripsFamily.set(widget, { end: trip.id, at: answer?.at }))
        : $.model;
    },
    Answered: ($, { id, at }) =>
      $.run(TripsFamily.set($.props.widget, { end: id, at })),
  },
  parts: () => ({}),
});
