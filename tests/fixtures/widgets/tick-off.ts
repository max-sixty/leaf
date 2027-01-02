/* One step of a list to tick off, as a page's author writes it. Done and its note are
 * each kept in an attribute, and a second press, or an emptied note, takes one back with
 * `{ value: null }`. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  RecordAction,
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";

const Message = UiSchema.TaggedEnum({
  Pressed: { value: Schema.NullOr(Schema.String) },
  Noted: { value: Schema.NullOr(Schema.String) },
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
    Noted: ($, { value }) =>
      $.run(RecordAction.make({ verb: "note", detail: { value } })),
  },
  view: (h) => {
    const done = h.props.state?.["mark"]?.value === "done";
    const note = h.props.state?.["note"]?.value;
    const noted = typeof note === "string";
    return renderHost(h, (root) =>
      root.children(
        h.button
          .attrs({
            type: "button",
            "data-of": "mark",
            "aria-pressed": done ? "true" : "false",
          })
          .on("click", Message.Pressed({ value: done ? null : "done" }))
          .children("Done"),
        h.button
          .attrs({ type: "button", "data-of": "note" })
          .on("click", Message.Noted({ value: noted ? null : "Gate code 41" }))
          .children(noted ? note : "Note"),
      ),
    );
  },
});

export default TickOff satisfies WidgetComponent;
