/* Compiled from shadow-reading.ts by build/typescript.mjs; edit that file. */ /* `<lf-shadow-reading>`: draws its authored words as one paragraph staged in its own
 * shadow root, where only a reading of the composed page finds them. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  sourceText,
  widgetProps,
} from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const StageReading = Mount.make(
  "test/ShadowReadingStage",
  { args: { words: Schema.String } },
  (node             , initial) =>
    Effect.sync(() => {
      const host = node.closest("lf-shadow-reading");
      if (!(host instanceof HTMLElement)) return Component.noop;
      const paragraph = document.createElement("p");
      paragraph.textContent = initial.words;
      mountShadowRoot(host, [paragraph]);
      return Component.noop;
    }),
);

const ShadowReading = Html.component({
  name: "ShadowReading",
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
