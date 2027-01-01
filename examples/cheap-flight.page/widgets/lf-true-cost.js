/* Each flight's whole cost to the hotel as one bar, and what becomes of the ticket's
 * saving. It knows only money. A press on a bar asks the choice's owner for that flight. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  Invoke,
  itemMarks,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";
import { costs, dollars, picked, stat, ticket, toTheDoor } from "../flights.js";

const Message = UiSchema.TaggedEnum({
  Picked: { id: Schema.String, name: Schema.String },
});

const against = (difference) =>
  difference === 0
    ? "the same"
    : `${dollars(Math.abs(difference))} ${difference < 0 ? "less" : "more"}`;

const TrueCost = Html.component({
  name: "TrueCost",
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

    const { flights } = plans;
    const flight = picked(plans, choice);
    const cheapest = flights.toSorted((a, b) => ticket(a) - ticket(b))[0];
    // The cheapest ticket is set against the flight the page advises, any other against
    // the cheapest.
    const other =
      flight === cheapest ? flights.find(({ id }) => id === plans.advised) : cheapest;
    const most = Math.max(...flights.map(toTheDoor));
    return renderHost(h, (root) =>
      root.children(
        flight
          ? h.div
              .class("stats")
              .children(
                stat(
                  h,
                  `Ticket, against ${other.name}`,
                  against(ticket(flight) - ticket(other)),
                ),
                stat(
                  h,
                  `All in, against ${other.name}`,
                  against(toTheDoor(flight) - toTheDoor(other)),
                ),
              )
          : h.p.class("unpicked").children("Pick a flight to compare it."),
        h.div.class("bars").children(
          flights.map((each) =>
            h.button
              .key(each.id)
              .class("bar-row")
              .attrs({
                ...itemMarks(each.id, origin, {
                  identity: each.id,
                  label: `Cost of the ${each.name}`,
                }),
                type: "button",
                disabled: !choice || choice.disabled ? "" : undefined,
                "aria-pressed": String(each === flight),
                "aria-description": costs(each)
                  .filter(({ cost }) => cost)
                  .map(({ name, cost }) => `${name} ${dollars(cost)}`)
                  .join(", "),
              })
              .on("click", Message.Picked({ id: each.id, name: each.name }))
              .children(
                h.span.class("name").children(each.name),
                h.span
                  .class("bar")
                  .attr("aria-hidden", "true")
                  .children(
                    costs(each)
                      .filter(({ cost }) => cost)
                      .map(({ kind, cost }) =>
                        h.span
                          .key(kind)
                          .attr("data-kind", kind)
                          .style({ width: `${(cost / most) * 100}%` })
                          .children(h.span.children(dollars(cost))),
                      ),
                  ),
                h.span.class("total").children(dollars(toTheDoor(each))),
              ),
          ),
        ),
        h.p
          .class("key")
          .children(
            costs(flights[0]).map(({ kind, name }) =>
              h.span.key(kind).attr("data-kind", kind).children(name),
            ),
          ),
      ),
    );
  },
});

export default TrueCost;
