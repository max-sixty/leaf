/* What the cancelled subscriptions would have cost over a year, out of what they all do.
 * It knows only money. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { InputReading, renderHost, widgetProps } from "/runtime/leaf.js";
import { cancelled, dollars } from "../subscriptions.js";

const overAYear = (subscriptions) =>
  12 * subscriptions.reduce((sum, { price }) => sum + price, 0);

const YearSaved = Html.component({
  name: "YearSaved",
  props: Schema.Struct({
    ...widgetProps,
    paid: Schema.optional(InputReading()),
    values: Schema.optional(InputReading()),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { paid, values } = h.props;
    if (!paid?.value) return renderHost(h, (root) => root.children());

    const { subscriptions } = paid.value;
    const now = overAYear(subscriptions);
    const saved = overAYear(
      subscriptions.filter((each) => cancelled(values?.value, each)),
    );
    return renderHost(h, (root) =>
      root.children(
        h.p
          .class("saved")
          .children(
            h.output.children(
              "You’d save ",
              h.strong.children(dollars(saved)),
              " a year",
            ),
          ),
        h.div
          .class("bar")
          .attr("aria-hidden", "true")
          .children(h.span.style({ width: `${(1 - saved / now) * 100}%` })),
        h.p
          .class("now")
          .children(
            `You pay ${dollars(now)} now`,
            saved ? ` and would pay ${dollars(now - saved)}.` : ".",
          ),
      ),
    );
  },
});

export default YearSaved;
