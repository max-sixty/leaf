/* Compiled from button-pairs.ts by build/typescript.mjs; edit that file. */ /* Two symbols, two worded buttons and a two-mode toggle, each built by Leaf's own
 * `offerAction`: `#quiet-back` and `#quiet-next` (symbols), `#plain-back` and
 * `#plain-next` (words), and `#mode-on` (pressed) beside `#mode-off`. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { offerAction } from "/runtime/lib/controls.js";

const BUTTONS = [
  ["quiet-back", "symbol", "previous"],
  ["quiet-next", "symbol", "next"],
  ["plain-back", "word"],
  ["plain-next", "word"],
  ["mode-on", "word"],
  ["mode-off", "word"],
]         ;

const MountPairs = Mount.make(
  "test/ButtonPairsMount",
  { args: {} },
  (node             ) =>
    Effect.sync(() => {
      for (const [id, role, icon] of BUTTONS) {
        const button = offerAction(role, "", id, { action: icon });
        button.id = id;
        if (id.startsWith("mode-"))
          button.setAttribute("aria-pressed", String(id === "mode-on"));
        node.append(button);
      }
      return Component.noop;
    }),
);

const ButtonPairs = Html.component({
  name: "ButtonPairs",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(h.div.style({ display: "contents" }).onMount(MountPairs({}))),
    ),
});

export default defineWidget("lf-button-pairs", ButtonPairs);
