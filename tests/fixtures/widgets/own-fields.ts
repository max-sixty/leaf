/* A widget as an author's first try often writes it. Its `form` keeps a name, a tick and
 * the note the tick asks for in its Model. Each of its data's `rows` has a button and a
 * field (`WidgetField`), whose words it records under `note`: with `attempt`, a field drawn
 * for a verb the tag does not declare, and otherwise naming no draft. With `why`, the
 * field shows the row's recorded note and records a change as the user leaves it. */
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
  Named: { value: Schema.String },
  Ticked: { on: Schema.Boolean },
  Noted: { value: Schema.String },
  Sent: {
    row: Schema.String,
    text: Schema.String,
    attempt: Schema.optional(Schema.String),
  },
  Pressed: { row: Schema.String },
});

const OwnFields = Html.component({
  name: "OwnFields",
  props: Schema.Struct({
    ...widgetProps,
    rows: Schema.optional(InputReading<readonly string[]>()),
  }),
  model: Schema.Struct({
    name: Schema.String,
    more: Schema.Boolean,
    note: Schema.String,
  }),
  message: Message,
}).make({
  init: () => ({ name: "", more: false, note: "" }),
  update: {
    Named: ($, { value }) => $.evolve({ name: value }),
    Ticked: ($, { on }) => $.evolve({ more: on }),
    Noted: ($, { value }) => $.evolve({ note: value }),
    Sent: ($, { row, text, attempt }) =>
      $.run(RecordAction.make({ verb: "note", detail: { row, text }, attempt })),
    Pressed: ($, { row }) =>
      $.run(RecordAction.make({ verb: "pick", detail: { value: row } })),
  },
  view: (h, { name, more, note }) => {
    const { id = "", attrs } = h.props;
    const noted = h.props.state?.["note"];
    const notes = (noted && "units" in noted ? noted.units : {}) as Record<
      string,
      { detail: { text?: string } }
    >;
    const mends = attrs?.["attempt"] !== undefined;
    return renderHost(h, (root) =>
      root.children(
        attrs?.["form"] === undefined
          ? null
          : h.form.children(
              h.input
                .attr("aria-label", "Name")
                .value(name)
                .on("input", ({ value }) => Message.Named({ value })),
              h.label.children(
                h.input
                  .attr("type", "checkbox")
                  .checked(more)
                  .on("change", ({ checked }) => Message.Ticked({ on: checked })),
                "More",
              ),
              more
                ? h.textarea
                    .attr("aria-label", "Note")
                    .value(note)
                    .on("input", ({ value }) => Message.Noted({ value }))
                : null,
            ),
        (h.props.rows?.value ?? []).map((row) =>
          h.div
            .key(row)
            .attr("data-row", row)
            .children(
              h.button
                .attr("type", "button")
                .on("click", Message.Pressed({ row }))
                .children(row),
              WidgetField(h, {
                key: "note",
                props: {
                  widget: id,
                  verb: mends ? "notes" : "note",
                  unit: row,
                  name: `note-${row}`,
                  label: `About ${row}`,
                  hint: "Say more",
                  sends: "send",
                  ...(attrs?.["why"] !== undefined && {
                    saved: notes[row]?.detail["text"] ?? "",
                  }),
                },
                onEmit: {
                  RequestedSend: ({ text, attempt }) =>
                    Message.Sent({
                      row,
                      text,
                      ...(mends && attempt && { attempt }),
                    }),
                },
              }),
            ),
        ),
      ),
    );
  },
});

export default OwnFields satisfies WidgetComponent;
