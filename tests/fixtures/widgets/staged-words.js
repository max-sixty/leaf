/* Compiled from staged-words.ts by build/typescript.mjs; edit that file. */ /* A widget that stages a sentence into its declared shadow root, in a paragraph of its
 * own there, `#staged`. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const StageWords = Mount.make("test/StagedWords", { args: {} }, (node             ) =>
  Effect.sync(() => {
    const host = node.closest("lf-staged-words");
    if (!host || host.shadowRoot) return Component.noop;
    const words = document.createElement("p");
    words.id = "staged";
    words.textContent = "Words a widget stages in its shadow root.";
    mountShadowRoot(host, [words]);
    return Component.noop;
  }),
);

const StagedWords = Html.component({
  name: "StagedWords",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.span.onMount(StageWords({})))),
});

export default defineWidget("lf-staged-words", StagedWords);
