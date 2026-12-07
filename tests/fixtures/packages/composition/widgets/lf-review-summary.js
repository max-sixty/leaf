import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  Contribute,
  defineWidget,
  drawAuthored,
  RecordAction,
  widgetProps,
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
    const controls = h.div.class("review-controls").children(
      h.p
        .class("review-result")
        .attr("data-lf-gen", "1")
        .attr("data-lf-said", "")
        .attr("data-outcome", typeof outcome === "string" ? outcome : "")
        .children(result),
      exhibit
        ? null
        : h.div.class("review-buttons").children(
            h.button
              .attrs(pressAttributes("word", "review-pass"))
              .attr("aria-disabled", available ? undefined : "true")
              .on("click", Message.Reviewed({ outcome: "pass" }))
              .children("Pass review"),
            h.button
              .attrs(pressAttributes("word", "review-fail"))
              .attr("aria-disabled", available ? undefined : "true")
              .on("click", Message.Reviewed({ outcome: "fail" }))
              .children("Fail review"),
          ),
    );
    const root = h.div
      .class("review-summary")
      .style({ display: "contents" })
      .children(drawAuthored(h, h.props.children ?? []), controls);
    return exhibit
      ? root
      : root.onMount(
          Contribute({
            keys: {
              title: "Review result",
              rows: [
                {
                  id: "review.pass",
                  title: "Pass review",
                  keys: ["p"],
                  control: ".review-pass",
                  bindingBadge: null,
                  when: available,
                },
                {
                  id: "review.fail",
                  title: "Fail review",
                  keys: ["f"],
                  control: ".review-fail",
                  bindingBadge: null,
                  when: available,
                },
              ],
            },
          }),
        );
  },
});

export default defineWidget("lf-review-summary", ReviewSummary);
