/* A widget that hands a box its view draws to a dependency, standing in for one that
 * builds the box that scrolls; the widget marks that box `data-lf-scroll`, since no view
 * of its draws it. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, renderHost, widgetProps } from "/runtime/effect-widget.js";

const Build = Mount.make("BuildScroller", { args: {} }, (node: HTMLElement) =>
  Effect.sync(() => {
    const box = document.createElement("div");
    box.id = "built";
    box.setAttribute("data-lf-scroll", "");
    box.style.cssText = "width:200px;overflow-x:auto;white-space:nowrap";
    box.innerHTML = '<span style="display:inline-block;width:900px">Wide</span>';
    node.append(box);
    return Component.noop;
  }),
);

export default defineWidget(
  "lf-built",
  Html.component({
    name: "Built",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => renderHost(h, (root) => root.children(h.div.onMount(Build({})))),
  }),
);
