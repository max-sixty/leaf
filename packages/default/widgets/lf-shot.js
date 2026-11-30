/* Compiled from lf-shot.ts by build/typescript.mjs; edit that file. */ import { Component } from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";
import { keptInTab } from "/runtime/widget-api.js";
import "/vendor/webawesome-views.js";
import {
  isView,
  readAttributes,
  savedInspection,
  Shot,
  shotQueries,
  watchedAttributes,
} from "./shot-component.js";

let nextOptionsId = 0;
const optionsIds = new WeakMap                     ();
defineWidget("lf-shot", Component.provide(Shot, shotQueries), {
  inputs: (host, reread, signal) => {
    // A script that restates the pair or its facts makes the shot read them again.
    const restated = new MutationObserver(reread);
    restated.observe(host, { attributes: true, attributeFilter: watchedAttributes });
    signal.addEventListener("abort", () => restated.disconnect());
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
      saved: savedInspection(keptInTab(host, "inspection")),
      reservedWidth: Number(host.dataset.lfMediaWidth ?? 0),
      reservedHeight: Number(host.dataset.lfMediaHeight ?? 0),
    };
  },
});
