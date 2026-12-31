/* `<lf-async-panel>`: says it has asynchronous painting under way as it mounts (a
 * `PendingTaskEvent`), and that painting rejects with "The instrument paint failed". */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";

const AsyncPaint = Mount.make("test/AsyncPaint", { args: {} }, (node: HTMLElement) =>
  Effect.sync(() => {
    const work = Promise.resolve().then(() => {
      throw new Error("The instrument paint failed");
    });
    node.dispatchEvent(new PendingTaskEvent(work));
    return Component.noop;
  }),
);

const AsyncPanel = Html.component({
  name: "AsyncPanel",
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
          .onMount(AsyncPaint({}))
          .children("Instrument"),
      ),
    ),
});

export default AsyncPanel satisfies WidgetComponent;
