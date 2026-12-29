/* Compiled from lf-review-summary.ts by build/typescript.mjs; edit that file. */ import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  RecordAction,
  widgetProps,

  withKeys,
} from "/runtime/effect-widget.js";
import { pressAttributes } from "/runtime/lib/controls.js";

const Outcome = Schema.Literals(["pass", "fail"]);
const Message = UiSchema.TaggedEnum({
  Reviewed: { outcome: Outcome },
});

const ReviewSummary = Html.component({
  name: "ReviewSummary",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Reviewed: ($, { outcome }) =>
      $.props.state?.review?.available
        ? $.run(
            RecordAction.make({
              verb: "review",
              detail: { outcome },
              says: outcome === "pass" ? "Passed review" : "Failed review",
            }).pipe(Command.asNoop),
          )
        : $.model,
  },
  view: (h) => {
    const review = h.props.state?.review;
    const outcome = review?.detail?.outcome;
    const available = Boolean(review?.available);
    const result =
      outcome === "pass"
        ? "Passed review"
        : outcome === "fail"
          ? "Failed review"
          : "Not reviewed";
    const exhibit = Boolean(h.props.exhibit);
    // Each key presses its button's click, and wears its key on the button's corner.
    const rows = exhibit
      ? []
      : [
          {
            id: "review.pass",
            title: "Pass review",
            keys: ["p"],
            when: available,
            message: Message.Reviewed({ outcome: "pass" }),
          },
          {
            id: "review.fail",
            title: "Fail review",
            keys: ["f"],
            when: available,
            message: Message.Reviewed({ outcome: "fail" }),
          },
        ];
    const button = (keys            , outcome                     , words        ) =>
      keys
        .control(h.button, `review.${outcome}`)
        .attrs(pressAttributes("word", `review-${outcome}`))
        .attr("aria-disabled", available ? undefined : "true")
        .style({ position: "relative" })
        .on("click", Message.Reviewed({ outcome }))
        .children(
          words,
          keys
            .badge(h.span, `review.${outcome}`)
            .style({ top: "0", left: "0", translate: "-50% -50%" }),
        );
    return drawRoot(h, (root) =>
      root.children(
        withKeys(h, { title: "Review result", at: "host", rows }, (keys) => [
          h.span
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(drawSource(h, h.props.children ?? [])),
          h.div.class("review-controls").children(
            h.p
              .class("review-result")
              .attr("data-lf-gen", "1")
              .attr("data-lf-said", "")
              .attr("data-outcome", typeof outcome === "string" ? outcome : "")
              .children(result),
            exhibit
              ? null
              : h.div
                  .class("review-buttons")
                  .children(
                    button(keys, "pass", "Pass review"),
                    button(keys, "fail", "Fail review"),
                  ),
          ),
        ]),
      ),
    );
  },
});

export default defineWidget("lf-review-summary", ReviewSummary);
