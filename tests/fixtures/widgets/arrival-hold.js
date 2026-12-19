/* Compiled from arrival-hold.ts by build/typescript.mjs; edit that file. */ /* A widget that holds the page's arrival: as it mounts, before the page presents, it
 * defers work past presentation (`afterPresentation`) that lands only once the page's
 * `window.__arrived()` is called. It draws nothing. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { afterPresentation } from "/runtime/widget-api.js";

const HoldArrival = Mount.make("test/HoldArrival", { args: {} }, () =>
  Effect.sync(() => {
    void afterPresentation(
      () => new Promise      ((done) => Object.assign(window, { __arrived: done })),
    );
    return Component.noop;
  }),
);

const ArrivalHold = Html.component({
  name: "ArrivalHold",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.onMount(HoldArrival({}))),
});

export default defineWidget("lf-arrival-hold", ArrivalHold);
