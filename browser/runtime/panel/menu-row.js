/* Compiled from menu-row.ts by build/typescript.mjs; edit that file. */ /* A row of the floating panel's lists as an Effect UI view draws it: a press across the
   panel's width with its name, and the end its lists keep beside it. */


import { pressAttributes } from "../lib/controls.js";

export const menuRow =      (
  h             ,
  label                 ,
  end                  ,
) =>
  h.button
    .attrs(pressAttributes("row", "lf-fp-item"))
    .children(
      h.span.class("lf-fp-label lf-row-main").attr("dir", "auto").children(label),
      end !== undefined
        ? h.span.class("lf-fp-end lf-row-end").children(end)
        : h.span.class("lf-fp-end lf-row-end"),
    );
