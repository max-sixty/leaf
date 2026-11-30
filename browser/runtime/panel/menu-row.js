/* Compiled from menu-row.ts by build/typescript.mjs; edit that file. */ /* A row of the floating panel's lists as an Effect UI view draws it: a press across the
   panel's width with its name, and the end its lists keep beside it. It is the row the
   panel's Lit lists draw (panel/floating-panel.js, `menuItem`), which it replaces once
   the last of them draws with Effect UI. The caller adds the press's handler and any
   marks of its own. */


import { pressAttributes } from "../lib/controls.js";

export const menuRow =      (h             , label                 ) =>
  h.button
    .attrs(pressAttributes("row", "lf-fp-item"))
    .children(
      h.span.class("lf-fp-label lf-row-main").children(label),
      h.span.class("lf-fp-end lf-row-end"),
    );
