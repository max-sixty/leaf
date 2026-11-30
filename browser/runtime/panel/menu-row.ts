/* A row of the floating panel's lists as an Effect UI view draws it: a press across the
   panel's width with its name, and at its end what the caller puts there. It is the
   row the panel's Lit lists draw (panel/floating-panel.js, `menuItem`), which it
   replaces once the last of them draws with Effect UI. The caller adds the press's
   handler. */
import type { View } from "@effect/ui";
import type { Html } from "/vendor/effect-ui.js";
import { pressAttributes } from "../lib/controls.js";

export function menuRow<Msg>(
  h: Html.H<Msg>,
  label: View.Input<Msg>,
  end: View.Input<Msg>,
  {
    key = null,
    current = false,
  }: {
    // The key the panel's place record restores the row by (records/history.js).
    key?: string | null;
    // Whether it is the row of the place the user is on, such as the version shown.
    current?: boolean;
  } = {},
) {
  return h.button
    .attrs(pressAttributes("row", "lf-fp-item"))
    .attr("data-lf-key", key ?? undefined)
    .attr("aria-current", current ? "location" : undefined)
    .children(
      h.span.class("lf-fp-label lf-row-main").children(label),
      h.span.class("lf-fp-end lf-row-end").children(end),
    );
}
