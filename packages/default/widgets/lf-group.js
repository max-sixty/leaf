/* Compiled from lf-group.ts by build/typescript.mjs; edit that file. */ /* lf-group: a named region of the page (`reading-role: group`). Draws its authored
 * children intact via `drawSource` and seats a Comment mark at its top-right corner when
 * the group stands live on the page with an `id`. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { ComposeThread } from "/runtime/threads.js";
import { Commentable, commentMark } from "./comment-mark.js";

const GroupMessage = UiSchema.TaggedEnum({
  PressedComment: {},
});

export const Group = Html.component({
  name: "Group",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: GroupMessage,
  reads: {
    commentable: {
      provider: Commentable,
      select: (_model, props) => props.id ?? "",
    },
  },
}).make({
  init: () => null,
  update: {
    PressedComment: ($) => $.run(ComposeThread.make({})),
  },
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        drawSource(h, h.props.children ?? []),
        commentMark(h, {
          commentable: h.reads.commentable,
          exhibit: h.props.exhibit,
          surface: h.props.surface,
          className: "lf-group-comment",
          onPress: GroupMessage.PressedComment(),
          configure: (press) => press.attr("data-lf-bar", ""),
        }),
      ),
    ),
});

export default defineWidget("lf-group", Group);
