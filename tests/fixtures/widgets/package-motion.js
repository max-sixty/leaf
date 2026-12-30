/* Compiled from package-motion.ts by build/typescript.mjs; edit that file. */ /* A package's motion control, served under one tag per tree: a pulse a package sheet
 * animates and a button whose chosen colour it transitions. The widget stages both in
 * its own shadow root when marked `deep`, and in the document otherwise. The pulse
 * keeps, in `ends`, the pseudo-element of each animation that finishes on it. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const tag =
  new URL(import.meta.url).pathname.split("/").at(-1)?.replace(/\.js$/, "") ?? "";

const MountMotion = Mount.make(
  `test/MotionMount:${tag}`,
  { args: { deep: Schema.Boolean } },
  (node             , { deep }) =>
    Effect.sync(() => {
      const host = node.closest(tag);
      if (!host) return Component.noop;
      const pulse = document.createElement("span");
      pulse.className = "pulse";
      pulse.textContent = "Working";
      const ends           = [];
      Object.assign(pulse, { ends });
      pulse.addEventListener("animationend", (event) => ends.push(event.pseudoElement));
      const button = document.createElement("button");
      button.textContent = "Choose";
      button.onclick = () => button.classList.toggle("chosen");
      const nodes = [pulse, button];
      if (deep) mountShadowRoot(host, nodes);
      else node.replaceChildren(...nodes);
      return Component.noop;
    }),
);

const MotionWidget = Html.component({
  name: "MotionWidget",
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
          .onMount(MountMotion({ deep: Object.hasOwn(h.props.attrs ?? {}, "deep") })),
      ),
    ),
});

export default defineWidget(tag, MotionWidget);
