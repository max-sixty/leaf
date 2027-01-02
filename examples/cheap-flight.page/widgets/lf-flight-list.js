/* The flights, one a line. It holds the flight the user is trying, which every other
 * widget reads and can change, and records it only when they press Book. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  itemMarks,
  Leaf,
  RecordAction,
  renderHost,
  widgetProps,
  withKeys,
} from "/runtime/leaf.js";
import { buttonView, radioGroup } from "/runtime/lib/controls.js";
import { clock, dollars, lands, ticket } from "../flights.js";

const Message = UiSchema.TaggedEnum({
  Tried: { id: Schema.String },
  Booked: {},
});

const flightsOf = (props) => props.plans?.value?.flights ?? [];
const bookedIn = (props) => props.state?.book.value ?? "";
/** The flight the widgets show: the one tried last, else the one booked, else the
 *  cheapest ticket, whose costs the page is about. New data can drop either of the first
 *  two, so each counts only while the data has it. */
const shown = ({ trying }, props) => {
  const flights = flightsOf(props);
  const kept = [trying, bookedIn(props)].find((id) =>
    flights.some((flight) => flight.id === id),
  );
  return kept ?? flights.toSorted((a, b) => ticket(a) - ticket(b))[0]?.id ?? "";
};

export default Html.component({
  name: "FlightList",
  props: Schema.Struct({ ...widgetProps, plans: Schema.optional(InputReading()) }),
  model: Schema.Struct({ trying: Schema.NullOr(Schema.String) }),
  message: Message,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Invoke" && ask.command === "--set"
          ? Message.Tried({ id: ask.value })
          : undefined,
      report: (model, props) => ({
        outputs: {
          choice: {
            value: shown(model, props),
            options: flightsOf(props).map(({ id, name }) => ({
              value: id,
              label: name,
            })),
            disabled: !props.state?.book.available && !props.exported,
          },
        },
      }),
    },
  },
}).make({
  init: () => ({ trying: null }),
  update: {
    Tried: ($, { id }) =>
      flightsOf($.props).some((flight) => flight.id === id)
        ? $.evolve({ trying: id })
        : $.model,
    Booked: ($) => {
      const { props, model } = $;
      const flight = flightsOf(props).find(({ id }) => id === shown(model, props));
      return flight && props.state?.book.available
        ? $.run(
            RecordAction.make({
              verb: "book",
              detail: { value: flight.id },
              summary: flight.name,
            }),
          )
        : model;
    },
  },
  view: (h, model) => {
    const { plans, state, exported } = h.props;
    const [trying, booked] = [shown(model, h.props), bookedIn(h.props)];
    const can = Boolean(state?.book.available);
    // In an exported page the user can try each flight and can't book one.
    const tries = can || exported;
    const flights = flightsOf(h.props);
    const rows = [
      ...flights.map(({ id, name }) => ({
        id: `flight.${id}`,
        title: `Try the ${name}`,
        message: Message.Tried({ id }),
        answer: true,
        when: tries,
      })),
      {
        id: "flight.book",
        title: "Book this flight",
        message: Message.Booked(),
        answer: true,
        when: can && trying !== booked,
      },
    ];
    return withKeys(h, { title: "Flights", rows }, (keys) =>
      renderHost(h, (root, placeNote) =>
        root.children(
          radioGroup(h, {
            label: "Flights",
            className: "flights",
            items: flights,
            value: ({ id }) => id,
            checked: ({ id }) => id === trying,
            disabled: !tries,
            onPick: ({ id }) => Message.Tried({ id }),
            render: (button, flight) =>
              itemMarks(button, flight.id, plans.origin, {
                label: `The ${flight.name}`,
              })
                .class("flight")
                .children(
                  h.span
                    .class("mark")
                    .children(keys.badge(h.kbd, `flight.${flight.id}`)),
                  h.strong
                    .class(flight.id === plans.value.advised ? "lf-recommended" : "")
                    .children(flight.name),
                  h.small.class("lf-tag").children(dollars(ticket(flight))),
                  h.span
                    .class("lands")
                    .children(
                      `lands ${clock(lands(flight)).slice(0, -3)}, bag ${flight.bag ? dollars(flight.bag) : "free"}`,
                    ),
                ),
          }),
          exported && !booked
            ? placeNote()
            : buttonView(h, "commit", "book", undefined, { key: "book" }, (press) =>
                keys
                  .control(press, "flight.book")
                  .attr("disabled", !can || trying === booked ? "" : undefined)
                  .on("click", Message.Booked())
                  .children(
                    booked && trying === booked ? "Booked" : "Book this flight",
                  ),
              ),
        ),
      ),
    );
  },
});
