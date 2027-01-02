/* lf-group: a named region of the page (`reading-role: group`). Draws its authored
 * children intact via `renderSource` and seats its Thread button (`ThreadMark`) at its
 * top-right corner when the group stands live on the page with an `id` and opens with
 * a visible heading (`h1`–`h6` or `<hgroup>` containing one). The button stands in the
 * room the heading keeps for it, so a heading the page's styles hide has none
 * (`WatchHeading`). Heading-less groups named by `label` leave the top-right corner to
 * their first child (such as a nested `lf-group` or `<pre>`). */
import { Html, Mount, Schema, Stream, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  type SourceElement,
  type SourceNode,
  widgetProps,
  ThreadMark,
} from "/runtime/leaf.js";
import { controlAttributes } from "/runtime/lib/controls.js";
import { nextPass, observeSize } from "/runtime/lib/effect-helpers.js";
import { openingTitle } from "/runtime/lib/element-title.js";

// Hidden elements keep their slot as `""` so a hidden child ahead of a heading still
// suppresses the Thread button where `group.css` does not pad the heading clear of it.
const visibleHeadingReader = {
  tagOf: (node: SourceElement) => (Object.hasOwn(node.attrs, "hidden") ? "" : node.tag),
  childrenOf: (node: SourceElement) => node.children,
};

const openingHeading = (children: readonly SourceNode[]): SourceElement | null =>
  openingTitle(
    visibleHeadingReader,
    { tag: "lf-group", key: "", attrs: {}, children },
    true,
  );

const Message = UiSchema.TaggedEnum({ HeadingStood: { inFlow: Schema.Boolean } });

// Hears whether the page's styles leave the opening heading, a `tag`, a place in the flow,
// now and as the group's size changes, since a page can hide it at some widths alone. A
// group that is not on show, as in a tab not selected, says nothing of its heading, so its
// button stays and opening the tab moves nothing.
export const WatchHeading = Mount.makeStream(
  "WatchGroupHeading",
  { args: { tag: Schema.String } },
  (controls: HTMLElement, { tag }) => {
    const group = controls.parentElement!;
    const heading = group.querySelector(`${tag}:not([hidden])`)!;
    const inFlow = () => {
      if (!heading.checkVisibility()) return false;
      for (let at = heading; at !== group; at = at.parentElement!)
        if (["absolute", "fixed"].includes(getComputedStyle(at).position)) return false;
      return true;
    };
    return observeSize(group).pipe(
      Stream.filter(() => group.checkVisibility()),
      Stream.map(inFlow),
      Stream.changes,
      // Taking the button away resizes the group, which its own observer's pass can't take.
      Stream.tap(() => nextPass),
      Stream.map((inFlow) => Message.HeadingStood({ inFlow })),
    );
  },
);

export const Group = Html.component({
  name: "Group",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ inFlow: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ inFlow: true }),
  update: { HeadingStood: ($, { inFlow }) => $.set({ inFlow }) },
  view: (h, { inFlow }) => {
    const children = h.props.children ?? [];
    const heading = openingHeading(children);
    const live =
      Boolean(h.props.id) &&
      heading !== null &&
      !h.props.readonly &&
      h.props.surface !== "message";
    return renderHost(h, (root) =>
      root.children(
        renderSource(h, children),
        live
          ? h.div
              .key(`controls:${heading.key}`)
              .onMount(WatchHeading({ tag: heading.tag }))
              .attrs(controlAttributes("div", "lf-group-controls"))
              // A trailing corner control, out of flow, so the group's last block
              // keeps no margin before it (rendered.css).
              .attr("data-lf-bar", "")
              .children(
                inFlow
                  ? ThreadMark(h, {
                      key: "comment",
                      props: { class: "lf-group-comment" },
                    })
                  : null,
              )
          : null,
      ),
    );
  },
});

export default Group satisfies WidgetComponent;
