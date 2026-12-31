/* A reply's widget whose presentation waits for content it fetches: it announces the
 * fetch of `/preparation-content` as pending work (`PendingTaskEvent`), and marks
 * itself `data-ready="yes"` once the fetch answers. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";

const Prepare = Mount.make("test/Preparation", { args: {} }, (node: HTMLElement) =>
  Effect.sync(() => {
    const host = node.closest("lf-preparation");
    if (!(host instanceof HTMLElement)) return Component.noop;
    host.dispatchEvent(
      new PendingTaskEvent(
        fetch("/preparation-content").then(() => {
          host.dataset.ready = "yes";
        }),
      ),
    );
    return Component.noop;
  }),
);

const Preparation = Html.component({
  name: "Preparation",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(Prepare({}))
          .children(renderSource(h, h.props.children ?? [])),
      ),
    ),
});

export default Preparation satisfies WidgetComponent;
