/* lf-group: a named region of the page (`reading-role: group`). Draws its authored
 * children intact via `renderSource` and seats its Thread button (`ThreadMark`) at its
 * top-right corner when the group stands live on the page with an `id` and opens with
 * a heading (`h1`–`h6` or `<hgroup>` containing one). The button stands in the room the
 * heading keeps for it, so a heading with no place in the page's flow, as one hidden
 * from sight for a screen reader, has none (`WatchHeading`). Such a group and a
 * heading-less one named by `label` leave the corner to what they show first. */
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
import { offerAttributes } from "/runtime/lib/controls.js";
import { observeSize } from "/runtime/lib/effect-helpers.js";
import { type MarkupReader, openingTitle } from "/runtime/lib/element-title.js";

const sourceReader: MarkupReader<SourceElement> = {
  tagOf: (node) => node.tag,
  childrenOf: (node) => node.children,
};

const openingHeading = (children: readonly SourceNode[]): SourceElement | null =>
  openingTitle(sourceReader, { tag: "lf-group", key: "", attrs: {}, children }, true);

const Message = UiSchema.TaggedEnum({ HeadingStood: { inFlow: Schema.Boolean } });

// Hears whether the page's styles leave the heading a place in the flow, now and as the
// group's size changes, since a page can hide it at some widths alone. A group that is
// not on show, as in a tab not selected, says nothing of its heading, so its button
// stays and opening the tab moves nothing.
export const WatchHeading = Mount.makeStream(
  "WatchGroupHeading",
  {},
  (controls: HTMLElement) => {
    const group = controls.parentElement;
    const heading = group?.firstElementChild;
    if (!heading) return Stream.empty;
    return Stream.concat(
      Stream.succeed(undefined),
      observeSize(group, { box: "border-box" }),
    ).pipe(
      Stream.filter(() => group.checkVisibility()),
      Stream.map(() =>
        Message.HeadingStood({
          inFlow:
            heading.checkVisibility() &&
            !["absolute", "fixed"].includes(getComputedStyle(heading).position),
        }),
      ),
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
              .onMount(WatchHeading())
              .attrs(offerAttributes("div", "lf-group-controls"))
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
