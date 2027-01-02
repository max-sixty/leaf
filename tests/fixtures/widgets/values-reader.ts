/* `<lf-values-reader>`: draws as JSON what the user has set in the widget its `for` names,
 * and asks that widget to cancel the gym. */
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
          to: $.props.attrs?.for ?? "",
          command: "--set",
          value: "gym=cancel",
        }),
      ),
  },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.output.children(JSON.stringify(h.props.values?.value ?? null)),
        h.button.on("click", Msg.Asked()).children("Cancel the gym"),
      ),
    ),
});

export default ValuesReader satisfies WidgetComponent;
