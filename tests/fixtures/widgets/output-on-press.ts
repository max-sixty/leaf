/* A producer whose button publishes `pick` in the wrong shape, and `picked`, which its
 * declaration doesn't name. Until then it publishes no value. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { Leaf, renderHost, type WidgetComponent, widgetProps } from "/runtime/leaf.js";
import { buttonAttributes } from "/runtime/lib/controls.js";

const Message = UiSchema.TaggedEnum({ Pressed: {} });

const Giver = Html.component({
  name: "Giver",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ given: Schema.Boolean }),
  message: Message,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      report: ({ given }) => ({
        outputs: given ? { pick: { who: "Ada" }, picked: "Ada" } : { pick: null },
      }),
    },
  },
}).make({
  init: () => ({ given: false }),
  update: { Pressed: ($) => $.evolve({ given: () => true }) },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.button
          .attrs(buttonAttributes("word"))
          .on("click", Message.Pressed())
          .children("Give"),
      ),
    ),
});

export default Giver satisfies WidgetComponent;
