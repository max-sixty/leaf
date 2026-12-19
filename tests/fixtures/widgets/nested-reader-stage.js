/* Compiled from nested-reader-stage.ts by build/typescript.mjs; edit that file. */ /* The declared element a test nests a reader region inside, under a shadow root the
 * test's own code attaches. It draws nothing of its own. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";

export default defineWidget(
  "lf-nested-reader",
  Html.component({
    name: "NestedReader",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
  }).make({ init: () => null, update: {}, view: (h) => drawRoot(h, (root) => root) }),
);
