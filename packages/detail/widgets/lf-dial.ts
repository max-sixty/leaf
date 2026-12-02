import { defineWidget } from "/runtime/effect-widget.js";
import { keptInTab } from "/runtime/widget-api.js";
import { Dial, checkedDepth } from "./dial.js";

defineWidget("lf-dial", Dial, {
  inputs: (host) => ({
    host,
    scope: host.parentElement ?? host,
    stored: checkedDepth(keptInTab(host, "depth")) ?? "read",
  }),
});
