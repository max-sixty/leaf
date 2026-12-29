/* Compiled from self-addressed-options.ts by build/typescript.mjs; edit that file. */ /* A page's own `lf-options`, which draws its authored options, counts each load of its
 * module on the window (`widgetLoads`), and exports its own address (`moduleUrl`)
 * beside a string that spells the expression it reads that address from (`prose`). A
 * published capture must load it once, at its own address, and leave the string as
 * written. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const loads          = Reflect.get(window, "widgetLoads");
Object.assign(window, { widgetLoads: (typeof loads === "number" ? loads : 0) + 1 });
export const moduleUrl = import.meta.url;
export const prose = "import.meta.url";

const View = Html.component({
  name: "lf-options",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.span
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
      ),
    ),
});

export default defineWidget("lf-options", View);
