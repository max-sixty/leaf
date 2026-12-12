/* Asking a widget to show a place of its own.

   Travel to a place a widget names by a key (a thread's datum, a link to
   `#<id>:<key>`, another widget's `Navigate`) asks the widget to draw it first, since
   only the widget knows which of its states shows it: a file folded away, a line not yet
   highlighted, a checkpoint in a recording.

   A question is a trip: an address and a number, so a second trip to one address, made
   once the reader has folded the place away again, is a new question, and an answer to
   an earlier trip ends no later one. Each seat hosts one `WidgetReveal`, which shares the
   trip under way with the widget once the widget stands drawn. A widget that draws some
   places only in some states reads it:

       reads: {
         reveal: {
           provider: WidgetReveal,
           optional: true,
           onChange: (trip) => (trip ? Msg.Asked({ trip }) : undefined),
           report: (model) => model.shown,
         },
       }

   Its `update` draws the place, and its report answers `{ id, at }`: the trip's number,
   and the key of the datum, or the `data-lf-address`, the widget drew the place under,
   or null for `at` where it has no such place. Until then it reports null.

   A trip ends at the widget's answer, at a newer trip to the widget, or as the widget
   fails or its seat closes; a widget whose code or data is still arriving hasn't
   answered yet. A widget that reads no trips shows what it shows, so the trip ends at
   once. There is no deadline, since travel itself ends as soon as the reader acts again
   (dom/user-intent.js). */
import {
  Command,
  Context,
  Effect,
  Html,
  Layer,
  Queue,
  Renderer,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";

const Trip = Schema.Struct({ id: Schema.Number, key: Schema.String });
type Trip = typeof Trip.Type;
const Answer = Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) });

/** What a trip came to: the address the widget drew the place under, null where it has
 *  no such place, or undefined where it ended with no answer. */
export type Shown = string | null | undefined;

// The door each seat's widget element opens onto its seat's trips, for as long as the
// seat's Mount on the element stands. Travel finds a widget by its element, as a link or
// a `refers` attribute names it, and lives outside the tree that draws the seat, so it
// asks through this.
const doors = new WeakMap<Element, (key: string) => Promise<Shown>>();

/** Ask `widget` to draw the place `key` names, and wait for what the trip comes to;
 *  null where no seat draws the widget, which then shows all it has. */
export const askWidget = (widget: Element, key: string): Promise<Shown> | null =>
  doors.get(widget)?.(key) ?? null;

// The trips made to a seat's widget: those asked, a new one, and what ends one.
export class SeatTrips extends Context.Service<
  SeatTrips,
  {
    readonly asked: Stream.Stream<Trip>;
    readonly ask: (key: string) => Promise<Shown>;
    readonly end: (id: number, at: Shown) => void;
  }
>()("leaf/SeatTrips") {}

/** Open `widget`'s door onto its seat's trips until the scope closes. */
export const openDoor = (widget: Element) =>
  Effect.flatMap(SeatTrips, ({ ask }) =>
    Effect.acquireRelease(
      Effect.sync(() => doors.set(widget, ask)),
      () =>
        Effect.sync(() => {
          if (doors.get(widget) === ask) doors.delete(widget);
        }),
    ),
  );

class EndTrip extends Command.Service<EndTrip>()("leaf/EndTrip", {
  args: {
    id: Schema.Number,
    at: Schema.Union([Schema.NullOr(Schema.String), Schema.Undefined]),
  },
}) {}

// `lookup` waits for the draw that issued the Command to commit, so the place a trip's
// answer names stands drawn as the trip ends.
const Committed = Renderer.ref<Element>("leaf/WidgetReveal.committed");

// A trip ends with the seat, as with a newer trip.
const seatTrips = Effect.gen(function* () {
  const asked = yield* Queue.unbounded<Trip>();
  let under: { id: number; end: (at: Shown) => void } | null = null;
  let trips = 0;
  const end = (at: Shown) => {
    under?.end(at);
    under = null;
  };
  yield* Effect.addFinalizer(() => Effect.sync(() => end(undefined)));
  return SeatTrips.of({
    asked: Stream.fromQueue(asked),
    ask: (key) => {
      end(undefined);
      const { promise, resolve } = Promise.withResolvers<Shown>();
      under = { id: ++trips, end: resolve };
      Queue.offerUnsafe(asked, { id: trips, key });
      return promise;
    },
    end: (id, at) => {
      if (under?.id === id) end(at);
    },
  });
});

/** What a seat provides its `WidgetReveal`: the trips made to its widget, for as long
 *  as the seat stands. */
export const seatTripsLayer = EndTrip.toLayer(
  Effect.map(
    SeatTrips,
    ({ end }) =>
      ({ id, at }) =>
        Effect.gen(function* () {
          yield* (yield* Renderer.Refs).lookup(Committed);
          end(id, at);
        }),
  ),
).pipe(Layer.provideMerge(Layer.effect(SeatTrips, seatTrips)));

const RevealMessage = UiSchema.TaggedEnum({
  // A new trip, or a move in what the one under way waits on: where the widget stands,
  // or what it reports.
  Moved: { trip: Schema.optional(Trip) },
});

/** Share provider each seat mounts around its widget, which tells the widget of the trip
 *  under way (the module header). `phase` is where the widget stands in its seat. */
export const WidgetReveal = Html.component({
  name: "leaf/WidgetReveal",
  props: Schema.Struct({ phase: Schema.Literals(["loading", "settled", "failed"]) }),
  model: Schema.NullOr(Trip),
  message: RevealMessage,
  shares: {
    value: ({ model, props }) => (props.phase === "settled" ? model : null),
    schema: Schema.NullOr(Trip),
    collects: {
      schema: Schema.NullOr(Answer),
      onChange: () => RevealMessage.Moved({}),
    },
  },
}).make({
  init: () => null,
  onPropsChange: () => RevealMessage.Moved({}),
  update: {
    Moved: ($, { trip = $.model }) => {
      const { phase } = $.props;
      if (!trip || phase === "loading") return $.set(trip);
      const answer = $.collected.find((report) => report?.id === trip.id);
      return phase === "failed" || answer || $.collected.length === 0
        ? $.set(null).run(EndTrip.make({ id: trip.id, at: answer?.at }))
        : $.set(trip);
    },
  },
  subscriptions: () => [
    Subscription.make(
      "leaf/Trips",
      Stream.unwrap(Effect.map(SeatTrips, ({ asked }) => asked)).pipe(
        Stream.map((trip) => RevealMessage.Moved({ trip })),
      ),
    ),
  ],
  parts: () => ({}),
});
