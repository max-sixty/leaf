/* The month ahead, a box a day, with each charge in the box of the day it falls on. It
 * knows dates. A press on a charge asks whatever holds the answers to cancel it, or to keep
 * it again. A cancelled charge stays in its box, crossed out, so a second press in the same
 * place takes the first one back. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  Invoke,
  itemMarks,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";
import { CANCEL, cancelled, dollars, KEEP } from "../subscriptions.js";

const Message = UiSchema.TaggedEnum({
  Pressed: { id: Schema.String, name: Schema.String, answer: Schema.String },
});

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Each day of a `YYYY-MM`, with its place in a week that starts on Monday. */
const daysOf = (month) => {
  const [year, number] = month.split("-").map(Number);
  const first = new Date(Date.UTC(year, number - 1, 1)).getUTCDay() + 6;
  const length = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return Array.from({ length }, (_, i) => ({ day: i + 1, place: (first + i) % 7 }));
};

const ChargeCalendar = Html.component({
  name: "ChargeCalendar",
  props: Schema.Struct({
    ...widgetProps,
    paid: Schema.optional(InputReading()),
    values: Schema.optional(InputReading()),
  }),
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: {
    Pressed: ($, { id, name, answer }) =>
      $.run(
        Invoke.make({
          to: $.props.attrs.for,
          command: "--set",
          value: String(new URLSearchParams({ [id]: answer })),
          label: `${answer}: ${name}`,
        }),
      ),
  },
  view: (h) => {
    const { paid, values } = h.props;
    if (!paid?.value) return renderHost(h, (root) => root.children());

    const charge = (each) => {
      const { id, name, price, day } = each;
      const gone = cancelled(values?.value, each);
      return itemMarks(h.button, id, paid.origin, { label: `${name} on day ${day}` })
        .class("charge")
        .attrs({
          type: "button",
          disabled: values?.value ? undefined : "",
          "aria-pressed": String(gone),
          "aria-label": `Cancel ${name}, ${dollars(price)}`,
        })
        .on("click", Message.Pressed({ id, name, answer: gone ? KEEP : CANCEL }))
        .children(h.span.children(name), " ", h.strong.children(dollars(price)));
    };
    return renderHost(h, (root) =>
      root.children(
        h.ol.class("month").children(
          daysOf(paid.value.month).map(({ day, place }) => {
            const charges = paid.value.subscriptions.filter((each) => each.day === day);
            return h.li
              .key(`day-${day}`)
              .attr("data-charges", String(charges.length))
              .style({ gridColumn: String(place + 1) })
              .children(
                h.span
                  .class("date")
                  .children(h.span.children(`${WEEK[place]} `), String(day)),
                charges.map(charge),
              );
          }),
        ),
      ),
    );
  },
});

export default ChargeCalendar;
