// <lf-chosen>: the choice another widget holds, as words.
//
// `Seat` passes `value` from the output of the widget its `for` names.
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";

const Chosen = Html.component({
  name: "Chosen",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => h.span.style({ display: "contents" }).children(h.props.value ?? ""),
});

export default defineWidget("lf-chosen", Chosen);
