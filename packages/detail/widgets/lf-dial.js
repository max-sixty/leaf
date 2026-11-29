// Compiled from lf-dial.ts by build/typescript.mjs; edit that file.
import { defineWidget } from "/runtime/effect-widget.js";
import { tabStore } from "/runtime/widget-api.js";
import "/vendor/webawesome-views.js";
import { Dial, checkedDepth } from "./dial.js";

defineWidget("lf-dial", Dial, {
  inputs: (host) => {
    const storageKey = `lf-dial:${host.id}`;
    return {
      host,
      scope: host.parentElement ?? host,
      groupName: `${host.id}-depth`,
      storageKey,
      stored: checkedDepth(tabStore.get(storageKey)) ?? "read",
    };
  },
});
