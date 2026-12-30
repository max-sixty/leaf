/* Compiled from shadow-link.ts by build/typescript.mjs; edit that file. */ /* A widget whose declared shadow tree holds a button that adds a link leaving the page
 * to that tree when pressed. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const MountShadowLink = Mount.make(
  "test/ShadowLink",
  { args: {} },
  (node             ) =>
    Effect.sync(() => {
      const host = node.closest("lf-shadow-link");
      if (!host) return Component.noop;
      const button = document.createElement("button");
      button.textContent = "Show shadow link";
      button.onclick = () => {
        const link = document.createElement("a");
        link.id = "shadow-link";
        link.href = "https://example.com/shadow";
        link.textContent = "shadow destination";
        host.shadowRoot?.append(link);
      };
      mountShadowRoot(host, [button]);
      return Component.noop;
    }),
);

const ShadowLink = Html.component({
  name: "ShadowLink",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.div.onMount(MountShadowLink({})))),
});

export default defineWidget("lf-shadow-link", ShadowLink);
