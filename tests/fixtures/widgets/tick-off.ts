/* One step of a list to tick off, as a page's author writes it. Done is kept in an
 * attribute, and a second press takes it back with `{ value: null }`. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  RecordAction,
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";

const Message = UiSchema.TaggedEnum({
  Pressed: { value: Schema.NullOr(Schema.String) },
});

const TickOff = Html.component({
  name: "TickOff",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: {
    Pressed: ($, { value }) =>
      $.run(RecordAction.make({ verb: "mark", detail: { value } })),
  },
  view: (h) => {
    const done = h.props.state?.["mark"]?.value === "done";
    return renderHost(h, (root) =>
      root.children(
        h.button
          .attrs({
            type: "button",
            "aria-pressed": done ? "true" : "false",
          })
          .on("click", Message.Pressed({ value: done ? null : "done" }))
          .children("Done"),
      ),
    );
  },
});

export default TickOff satisfies WidgetComponent;
