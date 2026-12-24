/* A row of the floating panel's lists as an Effect UI view draws it: a press across the
   panel's width with its name, and the end its lists keep beside it. */
import type { View } from "effect/ui";
import type { Html } from "/vendor/effect-ui.js";
import { pressAttributes } from "../lib/controls.js";

export const menuRow = <Msg>(
  h: Html.H<Msg>,
  label: View.Input<Msg>,
  end?: View.Input<Msg>,
) =>
  h.button
    .attrs(pressAttributes("row", "lf-fp-item"))
    .children(
      h.span.class("lf-fp-label lf-row-main").attr("dir", "auto").children(label),
      end !== undefined
        ? h.span.class("lf-fp-end lf-row-end").children(end)
        : h.span.class("lf-fp-end lf-row-end"),
    );
