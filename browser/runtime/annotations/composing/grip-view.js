/* Compiled from grip-view.ts by build/typescript.mjs; edit that file. */ /* The grip a floating comment surface is carried by (annotation-overlay/surface-grip.js),
   as the comment box's view and the thread card's draw it: a box over the surface that
   takes no input itself, holding the band's four edges, which do
   (annotation-chrome.css, `.lf-surface-grip`). */
import { Html } from "/vendor/effect-ui.js";
import { DRAG_TITLE } from "../../base/voice.js";

export const gripView =      (h             ) =>
  h.div
    .key("grip")
    .class("lf-ui lf-surface-grip")
    .attr("title", DRAG_TITLE)
    .children(h.div, h.div, h.div, h.div);
