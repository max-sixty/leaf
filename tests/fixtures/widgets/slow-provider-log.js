/* Compiled from slow-provider-log.ts by build/typescript.mjs; edit that file. */ /* `<lf-slow-log>`: a log of 60 entries bounded at its end, under a provider that is
 * built only once the page's script resolves `window.lfBuilt`, so a test can read the
 * frame that draws the log before the provider exists. */
import { Component, Effect, Html, Layer, Schema } from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

/** The promise the page's script resolves to build the provider. */
const built = ()                   => {
  const promise          = Reflect.get(window, "lfBuilt");
  return promise instanceof Promise ? promise : Promise.resolve();
};

const Log = Html.component({
  name: "SlowLog",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.div
          .attr("id", "log")
          .style({ maxBlockSize: "120px", overflow: "auto" })
          .pipe(asReadingRegion({ name: "", scrollable: "end" }))
          .children(Array.from({ length: 60 }, (_, n) => h.p.children(`Entry ${n}`))),
      ),
    ),
});

export default defineWidget(
  "lf-slow-log",
  Log.pipe(Component.provide(Layer.effectDiscard(Effect.promise(built)))),
);
