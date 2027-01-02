/* Two people as plain buttons, which the widget declares neither as items nor parts. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { type WidgetComponent, renderHost, widgetProps } from "/runtime/leaf.js";

const UndeclaredButtons = Html.component({
  name: "UndeclaredButtons",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(["Amara", "Dev"].map((name) => h.button.key(name).children(name))),
    ),
});

export default UndeclaredButtons satisfies WidgetComponent;
