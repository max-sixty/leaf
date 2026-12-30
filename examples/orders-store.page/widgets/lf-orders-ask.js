/* lf-orders-ask: one thing on the board the user can ask the agent about, such as a
 * reading. Its authored content stands as written; at its end a lane offers Ask, which
 * opens Leaf's comment box on this element. Leaf marks and opens its conversations. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { ComposeThread } from "/runtime/threads.js";
import { lane } from "../orders.js";

const Msg = UiSchema.TaggedEnum({ Asked: {} });

const Ask = Html.component({
  name: "lf-orders-ask",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Msg,
}).make({
  init: () => null,
  update: { Asked: ($) => $.run(ComposeThread.make({})) },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        (h.props.children ?? []).map((child) => renderSource(h, child)),
        h.props.readonly
          ? null
          : lane(h, { name: h.props.attrs?.label ?? "this", ask: Msg.Asked() }),
      ),
    ),
});

export default defineWidget("lf-orders-ask", Ask);
