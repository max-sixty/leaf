import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  RecordAction,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { buttonAttributes } from "/runtime/lib/controls.js";

/** @typedef {import("/runtime/effect-widget.js").WidgetKeys} WidgetKeys */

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
              summary: outcome === "pass" ? "Passed review" : "Failed review",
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
    const exhibit = Boolean(h.props.readonly);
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
    /**
     * @param {WidgetKeys} keys
     * @param {typeof Outcome.Type} outcome
     * @param {string} words
     */
    const button = (keys, outcome, words) =>
      keys
        .control(h.button, `review.${outcome}`)
        .attrs(buttonAttributes("word", `review-${outcome}`))
        .attr("aria-disabled", available ? undefined : "true")
        .style({ position: "relative" })
        .on("click", Message.Reviewed({ outcome }))
        .children(
          words,
          keys
            .badge(h.span, `review.${outcome}`)
            .style({ top: "0", left: "0", translate: "-50% -50%" }),
        );
    return renderHost(h, (root) =>
      root.children(
        renderSource(h, h.props.children ?? []),
        withKeys(h, { title: "Review result", at: "host", rows }, (keys) =>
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
        ),
      ),
    );
  },
});

export default defineWidget("lf-review-summary", ReviewSummary);
