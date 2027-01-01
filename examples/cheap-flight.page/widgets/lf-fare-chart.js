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

const OPENS = 4 * 60;
const CLOSES = 22 * 60;
const LEAST = 75;
const MOST = 335;
const across = (at) => `${((at - OPENS) / (CLOSES - OPENS)) * 100}%`;
const up = (fare) => `${((fare - LEAST) / (MOST - LEAST)) * 100}%`;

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
    const served = minutes(plans.firstTrain.reaches) + plans.airportBy;
    return renderHost(h, (root) =>
      root.children(
        h.div.class("plot").children(
          [100, 200, 300].map((fare) =>
            h.span
              .key(`fare-${fare}`)
              .class("fare")
              .style({ bottom: up(fare) })
              .children(h.span.children(dollars(fare))),
          ),
          [6, 9, 12, 15, 18, 21].map((hour) =>
            h.span
              .key(`hour-${hour}`)
              .class("tick")
              .style({ left: across(hour * 60) })
              .children(hour === 12 ? "noon" : clock(hour * 60).replace(":00", "")),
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
