/* Compiled from shadow-word.ts by build/typescript.mjs; edit that file. */ /* A widget that renders one word, its own tag, into its declared shadow tree. A test
 * serves it under each tag it needs, and it reads that tag from its own address, since
 * Leaf serves a widget's module at `widgets/<tag>.js`. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const tag =
  new URL(import.meta.url).pathname.split("/").at(-1)?.replace(/\.js$/, "") ?? "";

const StageWord = Mount.make("test/ShadowWord", { args: {} }, (node             ) =>
  Effect.sync(() => {
    const host = node.closest(tag);
    if (!host || host.shadowRoot) return Component.noop;
    const word = document.createElement("span");
    word.textContent = tag;
    mountShadowRoot(host, [word]);
    return Component.noop;
  }),
);

const ShadowWord = Html.component({
  name: "ShadowWord",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.div.onMount(StageWord({})))),
});

export default defineWidget(tag, ShadowWord);
