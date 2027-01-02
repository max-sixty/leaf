/* The head of a band of rows that the user folds, in Fleet's sidebar and in its chat. */
import type { Html } from "/vendor/effect-ui.js";
import { buttonAttributes } from "/runtime/lib/controls.js";

/** The band's name and its count, inside Leaf's shared `.lf-rows-head` band so folding and
 *  open bands share one heading surface. `id` is its name to what glides the rows. */
export const bandToggle = <M>(
  h: Html.H<M>,
  band: {
    readonly id: string;
    readonly label: string;
    readonly count: number;
    readonly open: boolean;
    readonly readonly?: boolean;
  },
  toggled: M,
) =>
  h.div
    .class("lf-rows-head")
    .attr("data-lf-glide", `band:${band.id}`)
    .children(
      h.button
        .attrs(buttonAttributes("row", "lf-fleet-band-toggle lf-disclosure-marker"))
        .attr("data-lf-band", "")
        .attr("aria-expanded", band.open ? "true" : "false")
        .attr("disabled", band.readonly ? "" : undefined)
        .on("click", toggled)
        .children(
          h.span.class("lf-row-main lf-fleet-band-label").children(band.label),
          h.span.class("lf-row-end lf-fleet-band-count").children(String(band.count)),
        ),
    );
