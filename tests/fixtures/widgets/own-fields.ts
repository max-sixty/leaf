/* A widget as an author's first try often writes it: each of its data's `rows` has a tick
 * that records as it changes, a button, and a field (`WidgetField`) whose words it records
 * under `note` without naming the draft they come from. `field` varies the field:
 *
 * - `misnamed`: it is drawn for a verb the tag doesn't declare.
 * - `saved`: it shows the row's recorded note, and records a change as the user leaves it.
 * - `picked`: it is drawn anew with each pick.
 * - `id`: a plain input with an id stands beside it. */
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
  Pressed: { value: Schema.String },
});

const OwnFields = Html.component({
  name: "OwnFields",
  props: Schema.Struct({
    ...widgetProps,
    rows: Schema.optional(InputReading<readonly string[]>()),
  }),
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: {
    Sent: ($, { row, text }) =>
      $.run(RecordAction.make({ verb: "note", detail: { row, text } })),
    Pressed: ($, { value }) =>
      $.run(RecordAction.make({ verb: "pick", detail: { value } })),
  },
  view: (h) => {
    const { id = "", attrs, state } = h.props;
    const kind = attrs?.["field"];
    const noted = state?.["note"];
    const saved = (row: string) =>
      noted && "units" in noted ? String(noted.units[row]?.detail["text"] ?? "") : "";
    return renderHost(h, (root) =>
      root.children(
        (h.props.rows?.value ?? []).map((row) =>
          h.div
            .key(row)
            .attr("data-row", row)
            .children(
              kind === "id" && h.input.attrs({ id: `why-${row}`, "aria-label": "Why" }),
              h.input
                .attrs({ type: "checkbox", "aria-label": `Fell ${row}` })
                .checked(state?.["pick"]?.value === `+${row}`)
                .on("change", ({ checked }) =>
                  Message.Pressed({ value: `${checked ? "+" : "-"}${row}` }),
                ),
              h.button
                .attr("type", "button")
                .on("click", Message.Pressed({ value: row }))
                .children(row),
              WidgetField(h, {
                key: kind === "picked" ? `note-${state?.["pick"]?.value}` : "note",
                props: {
                  widget: id,
                  verb: kind === "misnamed" ? "notes" : "note",
                  unit: row,
                  name: `note-${row}`,
                  label: `About ${row}`,
                  hint: "Say more",
                  ...(kind === "saved" ? { saved: saved(row) } : { sends: "send" }),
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
