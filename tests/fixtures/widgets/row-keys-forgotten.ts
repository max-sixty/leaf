/* Two boxes drawn by one view with the same keys, whose author forgot each one's `key`. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
  withKeys,
} from "/runtime/leaf.js";

const RowKeysForgotten = Html.component({
  name: "RowKeysForgotten",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        ["a", "b"].map((id) =>
          h.p.key(id).children(
            withKeys(
              h,
              {
                title: "On a box",
                rows: [{ id: "box.move", title: "Move", keys: ["ArrowRight"] }],
              },
              (keys) => keys.scope(h.span).children(id),
            ),
          ),
        ),
      ),
    ),
});

export default RowKeysForgotten satisfies WidgetComponent;
