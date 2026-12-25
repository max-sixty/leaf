/* Compiled from shadow-vote.ts by build/typescript.mjs; edit that file. */ /* `<lf-vote>`: one button, built as a `commit` in a shadow tree, which
 * records a `vote` and shows pressed while the vote stands. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  RecordAction,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";
import { offerActionElement } from "/runtime/lib/controls.js";
import { shadowStage } from "/runtime/widget-api.js";

const Stage = Mount.make(
  "test/VoteStage",
  { args: { pressed: Schema.Boolean } },
  (node             , { pressed }) =>
    Effect.sync(() => {
      const vote = offerActionElement(document.createElement("button"), "commit");
      vote.textContent = "Vote";
      vote.setAttribute("aria-pressed", String(pressed));
      shadowStage(node, [vote]);
      return Component.noop;
    }),
);
const Message = UiSchema.TaggedEnum({ Vote: {} });

const Vote = Html.component({
  name: "Vote",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Vote: ($) =>
      $.run(
        RecordAction.make({
          verb: "vote",
          detail: { value: "yes" },
          says: "Voted yes",
        }).pipe(Command.asNoop),
      ),
  },
  view: (h) => {
    const pressed = h.props.state?.vote?.value === "yes";
    return drawRoot(h, (root) =>
      root
        .on("click", Message.Vote())
        .children(h.div.key(`pressed:${pressed}`).onMount(Stage({ pressed }))),
    );
  },
});

export default defineWidget("lf-vote", Vote);
