// Compiled from menu-row.ts by build/typescript.mjs; edit that file.
/* A row of the floating panel's lists as an Effect UI view draws it: a press across the
   panel's width with its name, and at its end what the caller puts there. It is the
   row the panel's Lit lists draw (panel/floating-panel.js, `menuItem`), which it
   replaces once the last of them draws with Effect UI. The caller adds the press's
   handler. */

import { pressAttributes } from "../lib/controls.js";

export function menuRow(h, label, end, { key = null, current = false } = {}) {
  return h.button
    .attrs(pressAttributes("row", "lf-fp-item"))
    .attr("data-lf-key", key ?? undefined)
    .attr("aria-current", current ? "location" : undefined)
    .children(
      h.span.class("lf-fp-label lf-row-main").children(label),
      h.span.class("lf-fp-end lf-row-end").children(end),
    );
}
