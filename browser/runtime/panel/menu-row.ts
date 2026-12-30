/* A row of the floating panel's lists as an Effect UI view draws it: a press across the
   panel's width with its name, and the end its lists keep beside it. */
import type { View } from "effect/ui";
import type { Html } from "/vendor/effect-ui.js";
import { buttonAttributes } from "../lib/controls.js";

export const menuRow = <Msg, R = never>(
  h: Html.H<Msg>,
  label: View.Input<Msg, R>,
  end?: View.Input<Msg, R>,
) =>
  h.button
    .attrs(buttonAttributes("row", "lf-fp-item"))
    .children(
      h.span.class("lf-fp-label lf-row-main").children(label),
      end !== undefined
        ? h.span.class("lf-fp-end lf-row-end").children(end)
        : h.span.class("lf-fp-end lf-row-end"),
    );
