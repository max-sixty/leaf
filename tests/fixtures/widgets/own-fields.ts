/* A widget as an author's first try often writes it: each of its data's `rows` has a tick
 * that records as it changes, a button, and a field (`WidgetField`) whose words it records
 * under `note` without naming the draft they come from. `field` varies the field:
 *
 * - `misnamed`: it is drawn for a verb the tag doesn't declare.
 * - `saved`: it shows the row's recorded note, and records a change as the user leaves it.
 * - `id`, `name`, `label`, `model`: a plain input stands beside it, with an id; a name, in
 *   a row that declares itself; neither, recording its words as it changes; or an id and a
 *   value the Model holds.
 * - `button`, `cancel`: the input has an id, and a Save that records its words. In
 *   `cancel`, Save and Escape close it. */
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
  Typed: { text: Schema.String },
  Closed: {},
  Saved: { row: Schema.String },
});

const OwnFields = Html.component({
  name: "OwnFields",
  props: Schema.Struct({
    ...widgetProps,
    rows: Schema.optional(InputReading<readonly string[]>()),
  }),
  model: Schema.Struct({ typed: Schema.String, closed: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ typed: "", closed: false }),
  update: {
    Sent: ($, { row, text }) =>
      $.run(RecordAction.make({ verb: "note", detail: { row, text } })),
    Pressed: ($, { value }) =>
      $.run(RecordAction.make({ verb: "pick", detail: { value } })),
    Typed: ($, { text: typed }) => $.evolve({ typed }),
    Closed: ($) => $.evolve({ closed: true }),
    Saved: ($, { row }) =>
      $.evolve({ closed: true }).run(
        RecordAction.make({ verb: "note", detail: { row, text: $.model.typed } }),
      ),
  },
  view: (h, { typed, closed }) => {
    const { id = "", attrs, state } = h.props;
    const kind = attrs?.["field"];
    const noted = state?.["note"];
    const saved = (row: string) =>
      noted && "units" in noted ? String(noted.units[row]?.detail["text"] ?? "") : "";
    const input = (row: string) => {
      const why = h.input.attr("aria-label", "Why");
      if (kind === "name") return why.attr("name", "why");
      if (kind === "label")
        return why.on("change", ({ value: text }) => Message.Sent({ row, text }));
      const named = why.attr("id", `why-${row}`);
      if (kind === "id") return named;
      if (kind === "cancel" || kind === "button")
        return closed && kind === "cancel"
          ? null
          : h.span.children(
              named
                .on("keydown", ({ key }) =>
                  key === "Escape" ? Message.Closed() : undefined,
                )
                .on("input", ({ value }) => Message.Typed({ text: value })),
              h.button
                .attr("type", "button")
                .on("click", Message.Saved({ row }))
                .children("Save"),
            );
      if (kind !== "model") return null;
      return named
        .value(typed)
        .on("input", ({ value }) => Message.Typed({ text: value }));
    };
    return renderHost(h, (root) =>
      root.children(
        (h.props.rows?.value ?? []).map((row) =>
          h.div
            .key(row)
            .attrs({
              "data-row": row,
              "data-lf-item": kind === "name" ? row : undefined,
            })
            .children(
              input(row),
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
                key: "note",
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
