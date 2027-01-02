/* Three boxes drawn by one view, each with the same keys under the same heading: Delete
 * takes out the box it is pressed in, as a click does, and an arrow moves that box. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
  withKeys,
} from "/runtime/leaf.js";
import { controlAttributes } from "/runtime/lib/controls.js";

const Message = UiSchema.TaggedEnum({
  Removed: { id: Schema.String },
  Moved: { id: Schema.String },
});

const RowKeysProbe = Html.component({
  name: "RowKeysProbe",
  props: Schema.Struct(widgetProps),
  model: Schema.Record(Schema.String, Schema.Number),
  message: Message,
}).make({
  init: () => ({ a: 0, b: 0, c: 0 }),
  update: {
    Removed: ($, { id }) =>
      Object.fromEntries(Object.entries($.model).filter(([each]) => each !== id)),
    Moved: ($, { id }) => ({ ...$.model, [id]: ($.model[id] ?? 0) + 1 }),
  },
  view: (h, boxes) =>
    renderHost(h, (root) =>
      root.children(
        h.ul.children(
          Object.entries(boxes).map(([id, at]) =>
            h.li.key(id).children(
              withKeys(
                h,
                {
                  title: "On a box",
                  key: id,
                  rows: [
                    {
                      id: "box.move",
                      title: "Move",
                      keys: ["ArrowRight"],
                      message: Message.Moved({ id }),
                    },
                    {
                      id: "box.remove",
                      title: "Remove",
                      keys: ["Delete"],
                      message: Message.Removed({ id }),
                    },
                  ],
                },
                (keys) =>
                  keys
                    .scope(h.button.attrs(controlAttributes("button", "")))
                    .on("click", Message.Removed({ id }))
                    .children(`${id} at ${at}`),
              ),
            ),
          ),
        ),
      ),
    ),
});

export default RowKeysProbe satisfies WidgetComponent;
