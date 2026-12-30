/* Compiled from idiom-tree.ts by build/typescript.mjs; edit that file. */ /* A widget that renders one of Leaf's idioms, a list of facts (`dl.lf-facts`), into
 * its declared shadow tree. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const StageIdioms = Mount.make(
  "test/IdiomTreeStage",
  { args: {} },
  (node             ) =>
    Effect.sync(() => {
      const host = node.closest("lf-idiom-tree");
      if (!host || host.shadowRoot) return Component.noop;
      const facts = document.createElement("dl");
      facts.className = "lf-facts";
      const label = document.createElement("dt");
      label.textContent = "Owner";
      const value = document.createElement("dd");
      value.textContent = "Imani";
      facts.append(label, value);
      mountShadowRoot(host, [facts]);
      return Component.noop;
    }),
);

const IdiomTree = Html.component({
  name: "IdiomTree",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.div.onMount(StageIdioms({})))),
});

export default defineWidget("lf-idiom-tree", IdiomTree);
