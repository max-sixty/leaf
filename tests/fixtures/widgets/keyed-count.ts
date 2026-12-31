/* A count with a button and a key that raise it (`withKeys`). */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({ Raised: {} });

const KeyedCount = Html.component({
  name: "KeyedCount",
  props: Schema.Struct(widgetProps),
  model: Schema.Number,
  message: Message,
}).make({
  init: () => 0,
  update: { Raised: ($) => $.model + 1 },
  view: (h, count) =>
    withKeys(
      h,
      {
        title: "Count",
        rows: [
          {
            id: "count.raise",
            title: "Raise the count",
            keys: ["+"],
            message: Message.Raised(),
          },
        ],
      },
      (keys) =>
        renderHost(h, (root) =>
          keys
            .scope(root)
            .children(
              keys
                .control(h.button, "count.raise")
                .on("click", Message.Raised())
                .children(`Raise ${count}`),
            ),
        ),
    ),
});

export default KeyedCount satisfies WidgetComponent;
