/* A seated obligation whose press paints optimistically before dispatching settlement. */
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { RecordAction, defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { ComposeThread, ThreadSeat, readThreads } from "/runtime/threads.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";

const Message = UiSchema.TaggedEnum({
  PressedSettle: {},
  Settled: {},
  PressedComment: {},
});

const SeatedVerdict = Html.component({
  name: "SeatedVerdict",
  props: Schema.Struct({
    ...widgetProps,
    commentable: Schema.Boolean,
    writing: Schema.Boolean,
  }),
  model: Schema.Struct({
    optimistic: Schema.Boolean,
  }),
  message: Message,
}).make({
  init: () => ({ optimistic: false }),
  update: {
    PressedSettle: ($) =>
      $.evolve({ optimistic: true }).run(
        RecordAction.make({ verb: "settle", detail: { answer: "yes" } }).pipe(
          Command.map(() => Message.Settled()),
        ),
      ),
    Settled: () => ({ optimistic: false }),
    PressedComment: ($) => $.run(ComposeThread.make({})),
  },
  view: (h, model) => {
    const { commentable, writing } = h.props;
    const settled =
      model.optimistic || Boolean(/** @type {any} */ (h.props.state)?.settle?.value);
    return h.div.style({ display: "contents" }).children(
      h.button
        .key("press")
        .attrs(offerAttributes("button", "lf-settle"))
        .attr("aria-pressed", settled ? "true" : "false")
        .on("click", Message.PressedSettle())
        .children(settled ? "Accepted" : "Accept"),
      h.div
        .key("threads")
        .attrs(offerAttributes("div", "lf-test-threads"))
        .onMount(ThreadSeat({})),
      actionPress(h, "symbol", "lf-test-comment", undefined, {
        action: "comment",
      })
        .key("comment")
        .attr("hidden", writing || !commentable ? "" : undefined)
        .on("click", Message.PressedComment()),
    );
  },
});

export function defineSeatedObligation() {
  defineWidget("lf-verdict", SeatedVerdict, {
    inputs(host, { get }) {
      const threads = readThreads(get, host);
      return {
        commentable: threads.commentable,
        writing: Boolean(threads.composing?.seated),
      };
    },
  });
}
