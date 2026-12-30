/* Compiled from design-rating.ts by build/typescript.mjs; edit that file. */ /* `<lf-rating>`: rates a design from 1 to 5 by five buttons, each recording a `rate`
 * action and showing pressed while its value is the rating in force. */
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  RecordAction,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";
import { buttonAttributes } from "/runtime/lib/controls.js";

const VALUES = ["1", "2", "3", "4", "5"];
const Message = UiSchema.TaggedEnum({ Rate: { value: Schema.String } });

const Rating = Html.component({
  name: "Rating",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Rate: ($, { value }) =>
      $.run(
        RecordAction.make({
          verb: "rate",
          detail: { value },
          summary: `Rated ${value} of 5`,
        }).pipe(Command.asNoop),
      ),
  },
  view: (h) => {
    const rate = h.props.state?.rate;
    return drawRoot(h, (root) =>
      root.class("ratings").children(
        VALUES.map((value) =>
          h.button
            .attrs(buttonAttributes("answer"))
            .attr("data-lf-part", `rate:${value}`)
            .attr("aria-pressed", rate?.value === value ? "true" : "false")
            .attr("aria-disabled", rate?.available ? "false" : "true")
            .on("click", Message.Rate({ value }))
            .children(value),
        ),
      ),
    );
  },
});

export default defineWidget("lf-rating", Rating);
