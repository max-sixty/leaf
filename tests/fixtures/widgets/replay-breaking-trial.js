/* Compiled from replay-breaking-trial.ts by build/typescript.mjs; edit that file. */ /* `<lf-trial>`: throws "trial replay broke" each time it draws. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";

const Trial = Html.component({
  name: "Trial",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: () => {
    throw new Error("trial replay broke");
  },
});

export default defineWidget("lf-trial", Trial);
