/* Compiled from shadow-text-callout.ts by build/typescript.mjs; edit that file. */ /* A callout that sets its authored words, as plain text, in a span in its own shadow
 * root. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  sourceText,
  widgetProps,
} from "/runtime/effect-widget.js";
import { shadowStage } from "/runtime/widget-api.js";

const StageSpan = Mount.make(
  "test/ClearanceCallout",
  { args: { text: Schema.String } },
  (host             , initial) =>
    Effect.sync(() => {
      const content = document.createElement("span");
      content.textContent = initial.text;
      shadowStage(host, [content]);
      return Component.noop;
    }),
);

const Callout = Html.component({
  name: "ClearanceCallout",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.onMount(
        StageSpan({ text: (h.props.children ?? []).map(sourceText).join("") }),
      ),
    ),
});

export default defineWidget("lf-callout", Callout);
