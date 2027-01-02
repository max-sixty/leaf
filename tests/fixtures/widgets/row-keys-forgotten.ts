/* Boxes drawn from data by one view, whose author gave none of them a `key`, and two of
 * which the data names alike: an arrow moves the box it is pressed in, and a digit picks
 * one, as far as there are digits. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
  withKeys,
} from "/runtime/leaf.js";

const NAMES = ["Ann", "Ann", "", "D", "E", "F", "G", "H", "I", "J"];
const Message = UiSchema.TaggedEnum({
  Moved: { at: Schema.Number },
  Picked: { at: Schema.Number },
});

const RowKeysForgotten = Html.component({
  name: "RowKeysForgotten",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    moved: Schema.Array(Schema.Number),
    picked: Schema.Number,
  }),
  message: Message,
}).make({
  init: () => ({ moved: NAMES.map(() => 0), picked: -1 }),
  update: {
    Moved: ($, { at }) =>
      $.evolve({ moved: (moved) => moved.map((by, each) => by + Number(each === at)) }),
    Picked: ($, { at }) => $.evolve({ picked: () => at }),
  },
  view: (h, { moved, picked }) =>
    renderHost(h, (root) =>
      root.children(
        withKeys(
          h,
          {
            title: "Picking a box",
            at: "host",
            rows: NAMES.map((name, at) => ({
              id: `box.pick-${name.toLowerCase()}`,
              title: name,
              keys: [String(at + 1)],
              message: Message.Picked({ at }),
            })),
          },
          () => h.output.children(`picked ${picked}`),
        ),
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
