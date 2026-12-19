/* Compiled from lf-chosen.ts by build/typescript.mjs; edit that file. */ // <lf-chosen>: the choice another widget holds, as words.
//
// `Seat` passes `value` from the output of the widget its `for` names.
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";

const Chosen = Html.component({
  name: "Chosen",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading        ()),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.props.value?.value ?? "")),
});

export default defineWidget("lf-chosen", Chosen);
