/* Compiled from commentable-card.ts by build/typescript.mjs; edit that file. */ /* A card that seats the threads about it and draws a Comment press, shown while Leaf
 * reads the card as commentable, which opens a comment box in its outlet. */
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { ComposeThread, readThreads, ThreadCards } from "/runtime/threads.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";

const CardCommentable = UiAtom.family(
  Atom.family((id        ) =>
    Atom.make((get) => (id ? Boolean(readThreads(get, id).commentable) : false)),
  ),
  { name: "TestCard.commentable" },
);

const Message = UiSchema.TaggedEnum({
  PressedComment: {},
});

const TestCard = Html.component({
  name: "TestCard",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
  message: Message,
  reads: {
    commentable: {
      provider: CardCommentable,
      select: (_model, props) => props.id ?? "",
    },
  },
}).make({
  init: () => ({}),
  update: {
    PressedComment: ($) => $.run(ComposeThread.make({})),
  },
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.div.style({ display: "contents" }).children(
          h.span
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(drawSource(h, h.props.children ?? [])),
          h.div
            .key("threads")
            .attrs(offerAttributes("div", "lf-test-threads"))
            .children(ThreadCards(h, { key: "cards", props: {} })),
          actionPress(
            h,
            "symbol",
            "lf-test-comment",
            undefined,
            { key: "comment", action: "comment" },
            (press) =>
              press
                .attr("hidden", h.reads.commentable ? undefined : "")
                .on("click", Message.PressedComment()),
          ),
        ),
      ),
    ),
});

export default defineWidget("lf-test-card", TestCard);
