/* A widget whose field stands only once its button is pressed. With `opens="kept"` it
 * stands open while its draft holds words. Discard shuts it. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  WidgetField,
  type WidgetComponent,
  Draft,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";

const Message = UiSchema.TaggedEnum({
  Toggled: {},
  Sent: {},
  Discarded: {},
});

const FoldedAnswer = Html.component({
  name: "FoldedAnswer",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: Message,
  reads: {
    draft: {
      provider: Draft,
      select: (_model, props) => ({ id: props.id ?? "", verb: "answer" }),
    },
  },
}).make({
  init: () => ({ open: false }),
  update: {
    Toggled: ($) => $.evolve({ open: (open) => !open }),
    Sent: ($) => $.model,
    Discarded: ($) =>
      $.evolve({ open: false }).run(
        Draft.discard({ id: $.props.id ?? "", verb: "answer" }),
      ),
  },
  view: (h, model) => {
    const kept = h.props.attrs?.["opens"] === "kept" && h.reads.draft?.text;
    const open = model.open || Boolean(kept);
    return renderHost(h, (root) =>
      root.children(
        h.button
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
                RequestedSend: () => Message.Sent(),
              },
            })
          : null,
        open
          ? h.button
              .attrs({ type: "button" })
              .on("click", Message.Discarded())
              .children("Discard")
          : null,
      ),
    );
  },
});

export default FoldedAnswer satisfies WidgetComponent;
