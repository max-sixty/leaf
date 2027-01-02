/* A list an author wrote with native controls: a box that records each thing ordered, a
 * radio group that records a choice, and a box whose tick only the widget holds. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  RecordAction,
  widgetProps,
} from "/runtime/leaf.js";

const Message = UiSchema.TaggedEnum({
  Ordered: { done: Schema.Boolean },
  Chose: { value: Schema.String },
  Showed: { all: Schema.Boolean },
});

const OrderList = Html.component({
  name: "OrderList",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ all: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ all: false }),
  update: {
    Ordered: ($, { done }) =>
      $.run(RecordAction.make({ verb: "order", detail: { done } })),
    Chose: ($, { value }) =>
      $.run(RecordAction.make({ verb: "choose", detail: { value } })),
    Showed: ($, { all }) => $.evolve({ all }),
  },
  view: (h, model) => {
    const detailOf = (verb: string) => {
      const held = h.props.state?.[verb];
      return held && "detail" in held ? held.detail : undefined;
    };
    return renderHost(h, (root) =>
      root.children(
        h.label.attr("data-of", "order").children(
          h.input
            .attr("type", "checkbox")
            .checked(detailOf("order")?.["done"] === true)
            .on("change", ({ checked }) => Message.Ordered({ done: checked })),
          " Broadband ordered",
        ),
        h.label.attr("data-of", "all").children(
          h.input
            .attr("type", "checkbox")
            .checked(model.all)
            .on("change", ({ checked }) => Message.Showed({ all: checked })),
          " Everything shown",
        ),
        ["fiber", "copper"].map((value) =>
          h.label
            .key(value)
            .attr("data-of", value)
            .children(
              h.input
                .attr("type", "radio")
                .attr("name", "line")
                .checked(detailOf("choose")?.["value"] === value)
                .on("change", Message.Chose({ value })),
              ` Line of ${value}`,
            ),
        ),
      ),
    );
  },
});

export default OrderList satisfies WidgetComponent;
