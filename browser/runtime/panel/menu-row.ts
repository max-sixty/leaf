/* A row of the floating panel's lists as an Effect UI view draws it: a press across the
   panel's width with its name, and the end its lists keep beside it. `CopyMenuRow`
   wires Leaf's copy behavior (`WatchCopy`, transport/copy-control.ts) directly onto the
   `menuRow` button so copy shortcuts in the menu and its groups own their element
   lifecycle declaratively. */
import type { View } from "effect/ui";
import { Mount } from "/vendor/effect-ui.js";
import type { Html } from "/vendor/effect-ui.js";
import { pressAttributes } from "../lib/controls.js";
import { actionSvg } from "../lib/icon-paths.js";
import { capitalized } from "../lib/words.js";
import { WatchCopy } from "../transport/copy-control.js";
import { PanelRowRef } from "./panel-helpers.js";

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
  readonly combobox?: boolean;
  readonly selected?: boolean;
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
    combobox = false,
    selected = false,
    onCopy,
    onError,
  }: CopyMenuRowOptions<Msg>,
) =>
  menuRow(h, `Copy ${label}`, actionSvg(h, "copy", "lf-fp-copy-icon"))
    .key(key)
    .ref(PanelRowRef.at(key))
    .attr("role", combobox ? "option" : undefined)
    .attr(
      "aria-selected",
      combobox && !disabled ? (selected ? "true" : "false") : undefined,
    )
    .attr(
      "data-lf-selected",
      combobox && !disabled ? (selected ? "true" : "false") : undefined,
    )
    .attr("data-lf-walk-key", disabled ? undefined : key)
    .attr("data-lf-row", row)
    .disabled(disabled)
    .prop("lfPreview", title ? () => ({ detail: [title] }) : null)
    .onMount(
      WatchCopy({
        value: copies,
        success: `${capitalized(label)} copied`,
        error: `${capitalized(label)} not copied · select it to copy`,
      }).pipe(Mount.map((outcome) => (outcome === "copied" ? onCopy : onError))),
    );
