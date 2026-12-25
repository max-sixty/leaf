/* Compiled from button-pairs.ts by build/typescript.mjs; edit that file. */ /* Two symbols, two worded buttons and a two-mode toggle, each built by Leaf's own
 * `actionPress`: `#quiet-back` and `#quiet-next` (symbols), `#plain-back` and
 * `#plain-next` (words), and `#mode-on` (pressed) beside `#mode-off`. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { actionPress } from "/runtime/lib/controls.js";

const BUTTONS = [
  ["quiet-back", "symbol", "previous"],
  ["quiet-next", "symbol", "next"],
  ["plain-back", "word"],
  ["plain-next", "word"],
  ["mode-on", "word"],
  ["mode-off", "word"],
]         ;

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
      root.children(
        BUTTONS.map(([id, role, action]) =>
          actionPress(h, role, "", id, { action }, (press) => {
            const button = press.key(id).attr("id", id);
            const pair = id.startsWith("mode-")
              ? button.attr("aria-pressed", id === "mode-on" ? "true" : "false")
              : button;
            return role === "word" ? pair.children(id) : pair;
          }),
        ),
      ),
    ),
});

export default defineWidget("lf-button-pairs", ButtonPairs);
