/* Compiled from shadow-reading.ts by build/typescript.mjs; edit that file. */ /* A widget that renders the text of its authored children as one paragraph in its
 * declared shadow tree. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  sourceText,
  widgetProps,
} from "/runtime/effect-widget.js";
import { shadowStage } from "/runtime/widget-api.js";

const StageReading = Mount.make(
  "test/NavShadowReading",
  { args: { words: Schema.String } },
  (node             , initial) =>
    Effect.sync(() => {
      const host = node.closest("lf-shadow-reading");
      if (!host) return Component.noop;
      const paragraph = document.createElement("p");
      paragraph.textContent = initial.words;
      shadowStage(host, [paragraph]);
      return Component.noop;
    }),
);

const ShadowReading = Html.component({
  name: "NavShadowReading",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.div.onMount(
          StageReading({
            words: (h.props.children ?? []).map(sourceText).join("").trim(),
          }),
        ),
      ),
    ),
});

export default defineWidget("lf-shadow-reading", ShadowReading);
