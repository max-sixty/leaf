/* Compiled from release-check-item.ts by build/typescript.mjs; edit that file. */ /* `<lf-check-item>`: a release-readiness check the user marks Approved or Blocked, or
 * comments on in Leaf's comment box, with the threads about it drawn beside it. An
 * exhibit draws its words and "Approved" without the controls. Two attributes make it
 * miss what a review of the widget looks for: `unguarded` draws the controls in an
 * exhibit too, and `unwired` makes its Comment button do nothing. */
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  RecordAction,
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { ComposeThread, ThreadCards } from "/runtime/threads.js";
import { pressAttributes } from "/runtime/lib/controls.js";

const Message = UiSchema.TaggedEnum({
  Mark: { value: Schema.String },
  Comment: {},
});

const has = (attrs                                              , name        ) =>
  attrs !== undefined && Object.hasOwn(attrs, name);

const CheckItem = Html.component({
  name: "CheckItem",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Mark: ($, { value }) =>
      $.run(
        RecordAction.make({
          verb: "mark",
          detail: { value },
          says: `Marked ${value}`,
        }).pipe(Command.asNoop),
      ),
    Comment: ($) =>
      has($.props.attrs, "unwired")
        ? $.model
        : $.run(ComposeThread.make({}).pipe(Command.asNoop)),
  },
  view: (h) => {
    if (h.props.exhibit && !has(h.props.attrs, "unguarded")) {
      return drawRoot(h, (root) =>
        root.children(
          h.span
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(drawSource(h, h.props.children ?? [])),
          h.span.attr("data-lf-gen", "1").children("Approved"),
        ),
      );
    }
    const mark = h.props.state?.mark;
    const verdict = mark?.value ?? null;
    return drawRoot(h, (root) =>
      root.children(
        h.span
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
        h.div.attr("data-lf-gen", "1").children(
          h.button
            .attrs(pressAttributes("answer"))
            .attr("aria-pressed", verdict === "approved" ? "true" : "false")
            .attr("aria-disabled", mark?.available ? "false" : "true")
            .on("click", Message.Mark({ value: "approved" }))
            .children("Approve"),
          h.button
            .attrs(pressAttributes("answer"))
            .attr("aria-pressed", verdict === "blocked" ? "true" : "false")
            .attr("aria-disabled", mark?.available ? "false" : "true")
            .on("click", Message.Mark({ value: "blocked" }))
            .children("Block"),
          h.button
            .attrs(pressAttributes("answer"))
            .on("click", Message.Comment())
            .children("Comment"),
        ),
        ThreadCards(h, { key: "threads", props: {} }),
      ),
    );
  },
});

export default defineWidget("lf-check-item", CheckItem);
