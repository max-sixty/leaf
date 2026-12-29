/* Compiled from mood-writer.ts by build/typescript.mjs; edit that file. */ /* A wrapper round its authored words whose `mood` steps each time it draws, so setting
 * its complete state again changes it. It serves under any tag, which it reads from its
 * own address. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const tag =
  new URL(import.meta.url).pathname.split("/").at(-1)?.replace(/\.js$/, "") ?? "";

let drawings = 0;

const MoodWidget = Html.component({
  name: "MoodWidget",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.attr("mood", String(++drawings)).children(
        h.span
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
      ),
    ),
});

export default defineWidget(tag, MoodWidget);
