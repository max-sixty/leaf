/* Compiled from row-notes.ts by build/typescript.mjs; edit that file. */ /* A list whose verb keeps one answer for each row (`by`), with a field on every row that
 * writes in that row's draft (`WidgetField`, `draft(id, verb, unit)`): `ask` records a
 * detail of its own, and `place` a member's place with the words beside it, which Leaf
 * gives back on undo. */
import {
  Command,
  Component,
  Effect,
  Html,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { draft, WidgetField } from "/runtime/widget-api.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  RecordAction,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Edited: { row: Schema.String, value: Schema.String },
  Sent: {
    row: Schema.String,
    text: Schema.String,
    attempt: Schema.optional(Schema.String),
  },
});
const SaveWords = Command.make(
  "test/SaveWords",
  {
    args: {
      id: Schema.String,
      verb: Schema.String,
      row: Schema.String,
      text: Schema.String,
    },
  },
  ({ id, verb, row, text }) =>
    Effect.sync(() => {
      draft(id, verb, row).save(text);
      return Component.noop;
    }),
);

const RowNotes = Html.component({
  name: "RowNotes",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: {
    Edited: ($, { row, value }) =>
      $.run(
        SaveWords.make({
          id: $.props.id ?? "",
          verb: $.props.attrs?.["by"] ?? "",
          row,
          text: value,
        }),
      ),
    Sent: ($, { row, text, attempt }) =>
      $.run(
        RecordAction.make({
          verb: $.props.attrs?.["by"] ?? "",
          detail:
            $.props.attrs?.["by"] === "ask"
              ? { row, text }
              : { unit: row, value: $.props.id, rank: "i", words: [text] },
          ...(attempt && { attempt }),
        }).pipe(Command.asNoop),
      ),
  },
  view: (h) => {
    const { id = "", attrs } = h.props;
    const by = attrs?.["by"] ?? "";
    return drawRoot(h, (root) =>
      root.children(
        drawSource(h, h.props.children ?? []),
        h.div.children(
          ["oak", "elm"].map((row) =>
            h.div
              .key(row)
              .attr("data-row", row)
              .children(
                WidgetField(h, {
                  key: "words",
                  props: {
                    widget: id,
                    verb: by,
                    unit: row,
                    name: `words-${row}`,
                    label: `About ${row}`,
                    hint: "Say more",
                    sends: "send",
                  },
                  onEmit: {
                    Edited: ({ value }) => Message.Edited({ row, value }),
                    RequestedSend: ({ text }) => {
                      const attempt = draft(id, by, row).read()?.attempt;
                      return Message.Sent({ row, text, ...(attempt && { attempt }) });
                    },
                  },
                }),
              ),
          ),
        ),
      ),
    );
  },
});

export default defineWidget("lf-rows", RowNotes);
