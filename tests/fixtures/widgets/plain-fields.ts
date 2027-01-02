/* A widget as an author's first try often writes it: each of its `rows` has a plain field
 * (`Why`), a Save that records its words under `note`, and a button that records the row
 * under `pick`. `kind` varies it:
 *
 * - `name`, `label`: the field has a name, in a row that declares itself, or only a label.
 *   Otherwise it has an id.
 * - `model`: the widget's Model holds the field's value.
 * - `closes`: Save and Escape close the field.
 * - `picked`: the field is drawn anew with each pick.
 * - `folded`: a button opens the field. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  RecordAction,
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";

const Message = UiSchema.TaggedEnum({
  Typed: { row: Schema.String, text: Schema.String },
  Saved: { row: Schema.String },
  Pressed: { value: Schema.String },
  Turned: { open: Schema.Boolean },
});

const PlainFields = Html.component({
  name: "PlainFields",
  props: Schema.Struct({
    ...widgetProps,
    rows: Schema.optional(InputReading<readonly string[]>()),
  }),
  model: Schema.Struct({
    typed: Schema.Record(Schema.String, Schema.String),
    open: Schema.NullOr(Schema.Boolean),
  }),
  message: Message,
}).make({
  init: () => ({ typed: {}, open: null }),
  update: {
    Typed: ($, { row, text }) =>
      $.evolve({ typed: (typed) => ({ ...typed, [row]: text }) }),
    Saved: ($, { row }) => {
      const text = $.model.typed[row] ?? "";
      const saved =
        $.props.attrs?.["kind"] === "closes" ? $.evolve({ open: false }) : $;
      return saved.run(RecordAction.make({ verb: "note", detail: { row, text } }));
    },
    Pressed: ($, { value }) =>
      $.run(RecordAction.make({ verb: "pick", detail: { value } })),
    Turned: ($, { open }) => $.evolve({ open }),
  },
  view: (h, { typed, open }) => {
    const { attrs, state } = h.props;
    const kind = attrs?.["kind"];
    const pick = String(state?.["pick"]?.value ?? "");
    const field = (row: string) => {
      const why = h.input
        .key(kind === "picked" ? pick : "why")
        .attrs({ "aria-label": "Why", title: pick || undefined })
        .on("input", ({ value: text }) => Message.Typed({ row, text }))
        .on("keydown", ({ key }) =>
          key === "Escape" && kind === "closes"
            ? Message.Turned({ open: false })
            : undefined,
        );
      if (kind === "label") return why;
      if (kind === "name") return why.attr("name", "why");
      const named = why.attr("id", `why-${row}`);
      return kind === "model" ? named.value(typed[row] ?? "") : named;
    };
    const shows = open ?? kind !== "folded";
    const button = (words: string, message: typeof Message.Type) =>
      h.button.key(words).attr("type", "button").on("click", message).children(words);
    return renderHost(h, (root) =>
      root.children(
        button("Open", Message.Turned({ open: true })),
        (h.props.rows?.value ?? []).map((row) =>
          h.div
            .key(row)
            .attrs({
              "data-row": row,
              "data-lf-item": kind === "name" ? row : undefined,
            })
            .children(
              shows && field(row),
              button("Save", Message.Saved({ row })),
              button(row, Message.Pressed({ value: row })),
            ),
        ),
      ),
    );
  },
});

export default PlainFields satisfies WidgetComponent;
