/* Compiled from lf-group.ts by build/typescript.mjs; edit that file. */ /* lf-group: a named region of the page (`reading-role: group`). Draws its authored
 * children intact via `drawSource` and seats a Comment mark at its top-right corner when
 * the group stands live on the page with an `id` and opens with a visible heading
 * (`h1`–`h6` or `<hgroup>` containing one). Heading-less groups named by `label` leave
 * the top-right corner to their first child (such as a nested `lf-group` or `<pre>`). */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,


  widgetProps,
} from "/runtime/effect-widget.js";
import { ComposeThread } from "/runtime/threads.js";
import { Commentable, commentMark } from "./comment-mark.js";

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

const visibleElement = (node            )                        =>
  typeof node !== "string" && !Object.hasOwn(node.attrs, "hidden");

// Matches `readings/declared-marks.js`'s `openingGroupHeading` on visible elements so
// the corner mark appears only where `group.css` pads the opening heading clear of it.
const hasOpeningHeading = (children                       )          => {
  for (const child of children) {
    if (typeof child === "string") {
      if (child.trim()) return false;
      continue;
    }
    if (!visibleElement(child)) return false;
    if (child.tag === "hgroup") {
      return child.children.some(
        (grand) => visibleElement(grand) && HEADING_TAGS.has(grand.tag),
      );
    }
    return HEADING_TAGS.has(child.tag);
  }
  return false;
};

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
  view: (h) => {
    const children = h.props.children ?? [];
    return drawRoot(h, (root) =>
      root.children(
        drawSource(h, children),
        hasOpeningHeading(children)
          ? commentMark(h, {
              commentable: h.reads.commentable,
              exhibit: h.props.exhibit,
              surface: h.props.surface,
              className: "lf-group-comment",
              onPress: GroupMessage.PressedComment(),
              configure: (press) => press.attr("data-lf-bar", ""),
            })
          : null,
      ),
    );
  },
});

export default defineWidget("lf-group", Group);
