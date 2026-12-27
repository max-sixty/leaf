/* Compiled from folded-answer.ts by build/typescript.mjs; edit that file. */ /* A widget whose field stands only once its button is pressed. With `opens="kept"` it
 * starts open where its draft holds words, and with `opens="never"` it offers no field. */
import {
  Command,
  Component,
  Effect,
  Html,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { draft, WidgetField } from "/runtime/widget-api.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Toggled: {},
  Edited: { value: Schema.String },
  Sent: {},
});
const SaveWords = Command.make(
  "test/SaveAnswer",
  { args: { id: Schema.String, text: Schema.String } },
  ({ id, text }) =>
    Effect.sync(() => {
      draft(id, "answer").save(text);
      return Component.noop;
    }),
);

const FoldedAnswer = Html.component({
  name: "FoldedAnswer",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: Message,
}).make({
  init: ($) => ({
    open:
      $.props.attrs?.["opens"] === "kept" &&
      Boolean(draft($.props.id ?? "", "answer").read()?.text),
  }),
  update: {
    Toggled: ($) => $.evolve({ open: (open) => !open }),
    Edited: ($, { value }) =>
      $.run(SaveWords.make({ id: $.props.id ?? "", text: value })),
    Sent: ($) => $.model,
  },
  view: (h, { open }) =>
    drawRoot(h, (root) =>
      root.children(
        h.props.attrs?.["opens"] === "never"
          ? "Answered"
          : h.button
              .attrs({ type: "button", "aria-expanded": open ? "true" : "false" })
              .on("click", Message.Toggled())
              .children("Write an answer"),
        open
          ? WidgetField(h, {
              key: "answer",
              props: {
                widget: h.props.id ?? "",
                verb: "answer",
                name: "answer",
                label: "Answer",
                hint: "Say more",
                sends: "send",
              },
              onEmit: {
                Edited: ({ value }) => Message.Edited({ value }),
                RequestedSend: () => Message.Sent(),
              },
            })
          : null,
      ),
    ),
});

export default defineWidget("lf-folded", FoldedAnswer);
