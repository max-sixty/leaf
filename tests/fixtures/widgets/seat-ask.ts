/* A widget of someone's own that asks a question and follows the authoring guide: it draws
 * the button that answers only where it isn't `readonly`, and knows nothing of exports. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  RecordAction,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";

const Message = UiSchema.TaggedEnum({ Took: {} });

const SeatAsk = Html.component({
  name: "lf-seat",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: {
    Took: ($) => $.run(RecordAction.make({ verb: "take", detail: { value: "12A" } })),
  },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.p.children("12A is by the window."),
        h.props.readonly
          ? null
          : h.button
              .attr("type", "button")
              .on("click", Message.Took())
              .children("Take it"),
      ),
    ),
});

export default SeatAsk satisfies WidgetComponent;
