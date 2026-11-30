/* Compiled from lf-dial.ts by build/typescript.mjs; edit that file. */ import { defineWidget } from "/runtime/effect-widget.js";
import { keptInTab } from "/runtime/widget-api.js";
import "/vendor/webawesome-views.js";
import { Dial, checkedDepth } from "./dial.js";

defineWidget("lf-dial", Dial, {
  inputs: (host) => ({
    host,
    scope: host.parentElement ?? host,
    groupName: `${host.id}-depth`,
    stored: checkedDepth(keptInTab(host, "depth")) ?? "read",
  }),
});
