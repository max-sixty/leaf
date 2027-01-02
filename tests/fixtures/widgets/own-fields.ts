/* A widget as an author's first try often writes it: each of its data's `rows` has a
 * button and a field (`WidgetField`), whose words it records under `note` without naming
 * the draft they come from. With `misnamed`, the field is drawn for a verb the tag does
 * not declare. With `plain`, a row has a plain input in place of each: `id` gives it an id,
 * `name` a name in a row that declares itself, `label` neither, and `model` an id and a
 * value the widget's Model holds. With `records`, an input records its words as it
 * changes. With `tick`, a row has a checkbox that records as it changes. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  RecordAction,
  WidgetField,
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";

const Message = UiSchema.TaggedEnum({
  Sent: { row: Schema.String, text: Schema.String },
  Pressed: { row: Schema.String },
  Ticked: { row: Schema.String, on: Schema.Boolean },
  Typed: { row: Schema.String, text: Schema.String },
});

const OwnFields = Html.component({
  name: "OwnFields",
  props: Schema.Struct({
    ...widgetProps,
    rows: Schema.optional(InputReading<readonly string[]>()),
  }),
  model: Schema.Struct({ typed: Schema.Record(Schema.String, Schema.String) }),
  message: Message,
}).make({
  init: () => ({ typed: {} }),
  update: {
    Sent: ($, { row, text }) =>
      $.run(RecordAction.make({ verb: "note", detail: { row, text } })),
    Pressed: ($, { row }) =>
      $.run(RecordAction.make({ verb: "pick", detail: { value: row } })),
    Ticked: ($, { row, on }) =>
      $.run(
        RecordAction.make({
          verb: "pick",
          detail: { value: `${on ? "+" : "-"}${row}` },
        }),
      ),
    Typed: ($, { row, text }) =>
      $.evolve({ typed: (typed) => ({ ...typed, [row]: text }) }),
  },
  view: (h, model) => {
    const { id = "", attrs } = h.props;
    const plain = attrs?.["plain"];
    const input = (row: string) => {
      const base = h.input.attr("aria-label", "Why");
      const field =
        attrs?.["records"] === undefined
          ? base
          : base.on("change", ({ value: text }) => Message.Sent({ row, text }));
      if (plain === "label") return field;
      if (plain === "name") return field.attr("name", "why");
      if (plain === "id") return field.attr("id", `why-${row}`);
      return field
        .attr("id", `why-${row}`)
        .value(model.typed[row] ?? "")
        .on("input", ({ value: text }) => Message.Typed({ row, text }));
    };
    return renderHost(h, (root) =>
      root.children(
        (h.props.rows?.value ?? []).map((row) =>
          h.div
            .key(row)
            .attr("data-row", row)
            .attr("data-lf-item", plain === "name" ? row : undefined)
            .children(
              plain !== undefined && input(row),
              attrs?.["tick"] !== undefined &&
                h.input
                  .attrs({ type: "checkbox", "aria-label": `Fell ${row}` })
                  .checked(h.props.state?.["pick"]?.value === `+${row}`)
                  .on("change", ({ checked: on }) => Message.Ticked({ row, on })),
              h.button
                .attr("type", "button")
                .on("click", Message.Pressed({ row }))
                .children(row),
              WidgetField(h, {
                key: "note",
                props: {
                  widget: id,
                  verb: attrs?.["misnamed"] === undefined ? "note" : "notes",
                  unit: row,
                  name: `note-${row}`,
                  label: `About ${row}`,
                  hint: "Say more",
                  sends: "send",
                },
                onEmit: { RequestedSend: ({ text }) => Message.Sent({ row, text }) },
              }),
            ),
        ),
      ),
    );
  },
});

export default OwnFields satisfies WidgetComponent;
