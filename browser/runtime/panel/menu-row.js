/* Compiled from menu-row.ts by build/typescript.mjs; edit that file. */ /* A row of the floating panel's lists as an Effect UI view draws it: a press across the
   panel's width with its name, and the end its lists keep beside it. `CopyMenuRow`
   wraps a `menuRow` trigger inside Web Awesome's copy button (`WaCopyButton` +
   `PresentCopy`, transport/copy-control.ts) so copy shortcuts in the menu and its
   groups own their element lifecycle declaratively. */


import { pressAttributes } from "../lib/controls.js";
import { actionSvg } from "../lib/icon-paths.js";
import { capitalized } from "../lib/words.js";
import { PresentCopy, WaCopyButton } from "../transport/copy-control.js";

export const menuRow =      (
  h             ,
  label                 ,
  end                  ,
) =>
  h.button
    .attrs(pressAttributes("row", "lf-fp-item"))
    .children(
      h.span.class("lf-fp-label lf-row-main").children(label),
      end !== undefined
        ? h.span.class("lf-fp-end lf-row-end").children(end)
        : h.span.class("lf-fp-end lf-row-end"),
    );












export const CopyMenuRow =      (
  h             ,
  {
    key,
    row,
    label,
    copies,
    disabled,
    title,
    onCopy,
    onError,
  }                         ,
) =>
  WaCopyButton(h)
    .key(key)
    .value(copies)
    .disabled(disabled)
    .on("wa-copy", onCopy)
    .on("wa-error", onError)
    .onMount(
      PresentCopy({
        className: "lf-fp-copy-item",
        label: "",
        success: `${capitalized(label)} copied`,
        error: `${capitalized(label)} not copied · select it to copy`,
        trigger: true,
      }),
    )
    .children(
      menuRow(h, `Copy ${label}`, actionSvg(h, "copy", "lf-fp-copy-icon"))
        .attr("data-lf-row", row)
        .disabled(disabled)
        .prop("lfPreview", title ? () => ({ detail: [title] }) : null),
    );
