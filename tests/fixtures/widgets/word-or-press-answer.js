/* Compiled from word-or-press-answer.ts by build/typescript.mjs; edit that file. */ /* `<lf-answer>`: a question the user answers in a word or a press, which says
 * "answered" once its Answer button is pressed. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";

const Msg = UiSchema.TaggedEnum({ Answered: {} });

const Answer = Html.component({
  name: "Answer",
  props: Schema.Struct(widgetProps),
  model: Schema.Boolean,
  message: Msg,
}).make({
  init: () => false,
  update: { Answered: () => true },
  view: (h, answered) =>
    drawRoot(h, (root) =>
      root.children(
        h.div.children(
          h.input.class("words").attr("aria-label", "Words"),
          h.button.on("click", Msg.Answered()).children("Answer"),
          answered ? h.output.children("answered") : null,
        ),
      ),
    ),
});

export default defineWidget("lf-answer", Answer);
