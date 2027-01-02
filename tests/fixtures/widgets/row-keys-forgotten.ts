/* Boxes drawn from data by one view, whose author gave none of them a `key`, and two of
 * which the data names alike: an arrow moves the box it is pressed in. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
  withKeys,
} from "/runtime/leaf.js";

const NAMES = ["Ann", "Ann", ""];
const Message = UiSchema.TaggedEnum({
  Moved: { at: Schema.Number },
});

const RowKeysForgotten = Html.component({
  name: "RowKeysForgotten",
  props: Schema.Struct(widgetProps),
  model: Schema.Array(Schema.Number),
  message: Message,
}).make({
  init: () => NAMES.map(() => 0),
  update: {
    Moved: ($, { at }) => $.set($.model.map((by, each) => by + Number(each === at))),
  },
  view: (h, moved) =>
    renderHost(h, (root) =>
      root.children(
        NAMES.map((name, at) =>
          h.p.key(String(at)).children(
            withKeys(
              h,
              {
                title: `On ${name}`,
                rows: [
                  {
                    id: "box.move",
                    title: "Move",
                    keys: ["ArrowRight"],
                    message: Message.Moved({ at }),
                  },
                ],
              },
              (keys) =>
                keys
                  .scope(h.span)
                  .attr("tabindex", "0")
                  .children(`${name} at ${moved[at]}`),
            ),
          ),
        ),
      ),
    ),
});

export default RowKeysForgotten satisfies WidgetComponent;
