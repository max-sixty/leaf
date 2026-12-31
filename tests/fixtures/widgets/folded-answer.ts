/* A widget whose field stands only once its button is pressed. With `opens="kept"` it
 * starts open where its draft holds words. Discard shuts it. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { WidgetField } from "/runtime/widget-api.js";
import {
  type WidgetComponent,
  Draft,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Toggled: {},
  Sent: {},
  Discarded: {},
});

const FoldedAnswerBody = Html.component({
  name: "FoldedAnswerBody",
  props: Schema.Struct({
    ...widgetProps,
    hasDraft: Schema.Boolean,
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: Message,
}).make({
  init: ($) => ({
    open: $.props.attrs?.["opens"] === "kept" && $.props.hasDraft,
  }),
  update: {
    Toggled: ($) => $.evolve({ open: (open) => !open }),
    Sent: ($) => $.model,
    Discarded: ($) =>
      $.evolve({ open: false }).run(
        Draft.discard({ id: $.props.id ?? "", verb: "answer" }),
      ),
  },
  view: (h, { open }) =>
    renderHost(h, (root) =>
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
    ),
});

const FoldedAnswer = Html.component({
  name: "FoldedAnswer",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    draft: {
      provider: Draft,
      select: (_model, props) => ({ id: props.id ?? "", verb: "answer" }),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    FoldedAnswerBody(h, {
      key: "body",
      props: { ...h.props, hasDraft: Boolean(h.reads.draft?.text) },
    }),
});

export default FoldedAnswer satisfies WidgetComponent;
