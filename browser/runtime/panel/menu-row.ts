/* A row of the floating panel's lists as an Effect UI view draws it: a press across the
   panel's width with its name, and the end its lists keep beside it. `CopyMenuRow`
   wraps a `menuRow` trigger inside Web Awesome's copy button (`WaCopyButton` +
   `PresentCopy`, transport/copy-control.ts) so copy shortcuts in the menu and its
   groups own their element lifecycle declaratively. */
import type { View } from "@effect/ui";
import type { Html } from "/vendor/effect-ui.js";
import { pressAttributes } from "../lib/controls.js";
import { actionSvg } from "../lib/icon-paths.js";
import { capitalized } from "../lib/words.js";
import { PresentCopy, WaCopyButton } from "../transport/copy-control.js";

export const menuRow = <Msg>(
  h: Html.H<Msg>,
  label: View.Input<Msg>,
  end?: View.Input<Msg>,
) =>
  h.button
    .attrs(pressAttributes("row", "lf-fp-item"))
    .children(
      h.span.class("lf-fp-label lf-row-main").children(label),
      end !== undefined
        ? h.span.class("lf-fp-end lf-row-end").children(end)
        : h.span.class("lf-fp-end lf-row-end"),
    );

export interface CopyMenuRowOptions<Msg> {
  readonly key: string;
  readonly row: string;
  readonly label: string;
  readonly copies: string;
  readonly disabled: boolean;
  readonly title: string | null;
  readonly onCopy: Msg;
  readonly onError: Msg;
}

export const CopyMenuRow = <Msg>(
  h: Html.H<Msg>,
  {
    key,
    row,
    label,
    copies,
    disabled,
    title,
    onCopy,
    onError,
  }: CopyMenuRowOptions<Msg>,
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
