/* A list whose verb keeps one answer for each row (`by`), with a field on every row that
 * writes in that row's draft (`WidgetField`): `ask` records a detail of its own, and
 * `place` a member's place with the words beside it. */
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { WidgetField } from "/runtime/widget-api.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  RecordAction,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Sent: {
    row: Schema.String,
    text: Schema.String,
    attempt: Schema.optional(Schema.String),
  },
});

const RowNotes = Html.component({
  name: "RowNotes",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: {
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
    return renderHost(h, (root) =>
      root.children(
        renderSource(h, h.props.children ?? []),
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
                    RequestedSend: ({ text, attempt }) =>
                      Message.Sent({ row, text, ...(attempt && { attempt }) }),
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
