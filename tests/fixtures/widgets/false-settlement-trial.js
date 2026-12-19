/* Compiled from false-settlement-trial.ts by build/typescript.mjs; edit that file. */ /* A trial holder's module that marks a settlement the log never decided: once the
 * page presents, it marks its holder settled on `shelve`, the fault a render check of
 * the settlement mark reports. It draws its authored members unchanged. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawAuthored,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";
import { keeps } from "/runtime/lib/keeps.js";

const MarkSettled = Mount.make("MarkSettled", {}, (node             ) =>
  Effect.gen(function* () {
    const host = node.closest("lf-trial");
    if (!host) return Component.noop;
    const mark = () => {
      if (host.isConnected) keeps(host, "data-lf-state", "shelve");
    };
    if (document.body.dataset["lfPresented"] === "1") {
      mark();
      return Component.noop;
    }
    const observer = new MutationObserver(() => {
      if (document.body.dataset["lfPresented"] !== "1") return;
      observer.disconnect();
      mark();
    });
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["data-lf-presented"],
    });
    yield* Effect.never.pipe(Effect.ensuring(Effect.sync(() => observer.disconnect())));
    return Component.noop;
  }),
);

const Trial = Html.component({
  name: "lf-trial",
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
          .style({ display: "contents" })
          .onMount(MarkSettled())
          .children(drawAuthored(h, h.props.children ?? [])),
      ),
    ),
});

export default defineWidget("lf-trial", Trial);
