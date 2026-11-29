// Compiled from lf-shot.ts by build/typescript.mjs; edit that file.
import { defineWidget } from "/runtime/effect-widget.js";
import { tabStore } from "/runtime/widget-api.js";
import "/vendor/webawesome-views.js";
import {
  inspectionKey,
  isView,
  readAttributes,
  savedInspection,
  Shot,
} from "./shot-component.js";

let nextOptionsId = 0;
const optionsIds = new WeakMap();
defineWidget("lf-shot", Shot, {
  inputs: (host) => {
    let optionsId = optionsIds.get(host);
    if (!optionsId) {
      do optionsId = `lf-shot-options-${++nextOptionsId}`;
      while (host.ownerDocument.getElementById(optionsId));
      optionsIds.set(host, optionsId);
    }
    const opening = host.getAttribute("view");
    return {
      host,
      optionsId,
      attributes: readAttributes(host),
      opening: isView(opening) ? opening : "slider",
      saved: savedInspection(tabStore.get(inspectionKey(host.id))),
      reservedWidth: Number(host.dataset.lfMediaWidth ?? 0),
      reservedHeight: Number(host.dataset.lfMediaHeight ?? 0),
    };
  },
});
