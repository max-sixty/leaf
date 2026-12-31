/* A page's own `lf-loader` whose load rejects after its first await: page code that
 * fails out of the user's sight, which a check of what a page authored reports by the
 * line that threw. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";

async function load(): Promise<void> {
  await null;
  throw new Error("the trace never loaded");
}

const Load = Mount.make("Load", {}, () =>
  Effect.sync(() => {
    void load();
    return Component.noop;
  }),
);

const Loader = Html.component({
  name: "lf-loader",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => renderHost(h, (root) => root.onMount(Load())),
});

export default Loader satisfies WidgetComponent;
