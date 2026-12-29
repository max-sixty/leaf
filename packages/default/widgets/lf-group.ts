/* lf-group: a named region of the page (`reading-role: group`). Draws its authored
 * children intact via `drawSource` and seats its Thread button (`ThreadMark`) at its
 * top-right corner when the group stands live on the page with an `id` and opens with
 * a visible heading (`h1`–`h6` or `<hgroup>` containing one). Heading-less groups
 * named by `label` leave the top-right corner to their first child (such as a nested
 * `lf-group` or `<pre>`). */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  type SourceElement,
  type SourceNode,
  widgetProps,
} from "/runtime/effect-widget.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { type MarkupReader, openingTitle } from "/runtime/lib/element-title.js";
import { ThreadMark } from "/runtime/threads.js";

type VisibleNode = Pick<SourceElement, "tag" | "attrs" | "children">;

// Matches `lib/element-title.js`'s `openingTitle` of a group on visible elements so
// the Thread button appears only where `group.css` pads the opening heading clear of it:
// a hidden element keeps its slot as `""` rather than being skipped, so a hidden child
// ahead of a heading still suppresses the button.
const visibleHeadingReader: MarkupReader<VisibleNode> = {
  tagOf: (node) => (Object.hasOwn(node.attrs, "hidden") ? "" : node.tag),
  childrenOf: (node) => node.children,
};

const hasOpeningHeading = (children: readonly SourceNode[]): boolean =>
  openingTitle(visibleHeadingReader, { tag: "lf-group", attrs: {}, children }, true) !==
  null;

export const Group = Html.component({
  name: "Group",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const children = h.props.children ?? [];
    const live =
      Boolean(h.props.id) &&
      hasOpeningHeading(children) &&
      !h.props.exhibit &&
      h.props.surface !== "message";
    return drawRoot(h, (root) =>
      root.children(
        drawSource(h, children),
        live
          ? h.div
              .attrs(offerAttributes("div", "lf-group-controls"))
              // A trailing corner control, out of flow, so the group's last block
              // keeps no margin before it (rendered.css).
              .attr("data-lf-bar", "")
              .children(
                ThreadMark(h, {
                  key: "comment",
                  props: { class: "lf-group-comment" },
                }),
              )
          : null,
      ),
    );
  },
});

export default defineWidget("lf-group", Group);
