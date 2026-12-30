// Draws the authored markup as it stands. page/jpeg-page.js paints the pictures and
// states each block as a visual part (`lfParts`).
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const Blocks = Html.component({
  name: "Blocks",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) => root.children(renderSource(h, h.props.children ?? []))),
});

export default defineWidget("lf-blocks", Blocks);
