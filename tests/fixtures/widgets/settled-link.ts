/* A widget whose link arrives after the page's first dressing: as it mounts it says it
 * has drawing under way (`PendingTaskEvent`), and a moment later draws a link that
 * leaves the page. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";

const MountSettled = Mount.make("test/SettledLink", { args: {} }, (node: HTMLElement) =>
  Effect.sync(() => {
    const host = node.closest("lf-settled-link");
    if (!host) return Component.noop;
    host.dispatchEvent(
      new PendingTaskEvent(
        new Promise<void>((resolve) =>
          setTimeout(() => {
            const link = document.createElement("a");
            link.id = "settled-link";
            link.dataset.lfGen = "";
            link.href = "https://example.com/settled";
            link.textContent = "settled destination";
            node.replaceChildren(link);
            resolve();
          }, 25),
        ),
      ),
    );
    return Component.noop;
  }),
);

const SettledLink = Html.component({
  name: "SettledLink",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(h.div.style({ display: "contents" }).onMount(MountSettled({}))),
    ),
});

export default SettledLink satisfies WidgetComponent;
