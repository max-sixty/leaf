/* `<lf-values-reader>`: draws as JSON what the widget its `for` names publishes, and asks
 * that widget for what `ask` says. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  Invoke,
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";

const Msg = UiSchema.TaggedEnum({ Asked: {} });

const ValuesReader = Html.component({
  name: "ValuesReader",
  props: Schema.Struct({ ...widgetProps, values: Schema.optional(InputReading()) }),
  model: Schema.Null,
  message: Msg,
}).make({
  init: () => null,
  update: {
    Asked: ($) =>
      $.run(
        Invoke.make({
          to: $.props.attrs.for ?? "",
          command: "--set",
          value: $.props.attrs.ask ?? "",
        }),
      ),
  },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.output.children(JSON.stringify(h.props.values?.value ?? null)),
        h.button.on("click", Msg.Asked()).children("Ask"),
      ),
    ),
});

export default ValuesReader satisfies WidgetComponent;
