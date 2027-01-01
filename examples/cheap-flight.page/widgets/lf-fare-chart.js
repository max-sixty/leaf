/* Each ticket against the hour it leaves, over the hours no train serves. It knows fares
 * and departures. A press on a dot asks the choice's owner for that flight. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  Invoke,
  itemMarks,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";
import { clock, dollars, leaves, minutes, picked, ticket } from "../flights.js";

const Message = UiSchema.TaggedEnum({
  Picked: { id: Schema.String, name: Schema.String },
});

const part = (value, from, to) => `${((value - from) / (to - from)) * 100}%`;
/** The multiples of `step` between `from` and `to`. */
const marks = (from, to, step) => {
  const first = Math.ceil(from / step);
  return Array.from(
    { length: Math.floor(to / step) - first + 1 },
    (_, i) => (first + i) * step,
  );
};

/* The hours and fares the flights cover, with room for the words round each dot. */
const plotOf = (flights) => {
  const departures = flights.map(leaves);
  const opens = Math.min(...departures) - 120;
  const closes = Math.max(...departures) + 135;
  const fares = flights.map(ticket);
  const [cheapest, dearest] = [Math.min(...fares), Math.max(...fares)];
  const spread = dearest - cheapest || dearest;
  const least = cheapest - spread * 0.4;
  const most = dearest + spread * 0.25;
  const step = [25, 50, 100, 250].find((each) => (most - least) / each <= 4) ?? 500;
  return {
    across: (at) => part(at, opens, closes),
    up: (fare) => part(fare, least, most),
    hours: marks(opens, closes, 180),
    fares: marks(least, most, step),
  };
};

const FareChart = Html.component({
  name: "FareChart",
  props: Schema.Struct({
    ...widgetProps,
    plans: Schema.optional(InputReading()),
    choice: Schema.optional(InputReading()),
  }),
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: {
    Picked: ($, { id, name }) =>
      $.run(
        Invoke.make({
          to: $.props.attrs.for,
          command: "--choose",
          value: id,
          label: `Chose “${name}”`,
        }),
      ),
  },
  view: (h) => {
    const plans = h.props.plans?.value;
    const origin = h.props.plans?.origin ?? null;
    const choice = h.props.choice?.value;
    if (!plans) return renderHost(h, (root) => root.children());

    const flight = picked(plans, choice);
    const { across, up, hours, fares } = plotOf(plans.flights);
    const served = minutes(plans.firstTrain.reaches) + plans.airportBy;
    return renderHost(h, (root) =>
      root.children(
        h.div.class("plot").children(
          fares.map((fare) =>
            h.span
              .key(`fare-${fare}`)
              .class("fare")
              .style({ bottom: up(fare) })
              .children(h.span.children(dollars(fare))),
          ),
          hours.map((at) =>
            h.span
              .key(`hour-${at}`)
              .class("tick")
              .style({ left: across(at) })
              .children(at === 720 ? "noon" : clock(at).replace(":00", "")),
          ),
          h.span
            .key("unserved")
            .class("unserved")
            .style({ width: across(served) })
            .children("No train in time"),
          plans.flights.map((each) =>
            h.button
              .key(each.id)
              .class("dot")
              .attrs({
                ...itemMarks(each.id, origin, {
                  identity: each.id,
                  label: `Ticket for the ${each.name}`,
                }),
                type: "button",
                disabled: !choice || choice.disabled ? "" : undefined,
                "aria-pressed": String(each === flight),
                "aria-label": `${each.name}, ${dollars(ticket(each))}`,
              })
              .style({ left: across(leaves(each)), bottom: up(ticket(each)) })
              .on("click", Message.Picked({ id: each.id, name: each.name }))
              .children(
                h.strong.children(dollars(ticket(each))),
                h.span.children(each.name),
              ),
          ),
        ),
      ),
    );
  },
});

export default FareChart;
