/* Two symbols, two worded buttons and a two-mode toggle, each built by Leaf's own
 * `actionPress`: `#quiet-back` and `#quiet-next` (symbols), `#plain-back` and
 * `#plain-next` (words), and `#mode-on` (pressed) beside `#mode-off`. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";
import { actionPress } from "/runtime/lib/controls.js";

const BUTTONS = [
  ["quiet-back", "symbol", "previous"],
  ["quiet-next", "symbol", "next"],
  ["plain-back", "word"],
  ["plain-next", "word"],
  ["mode-on", "word"],
  ["mode-off", "word"],
] as const;

const ButtonPairs = Html.component({
  name: "ButtonPairs",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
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

export default ButtonPairs satisfies WidgetComponent;
