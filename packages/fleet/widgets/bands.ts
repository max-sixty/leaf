/* The head of a band of rows that the user folds, in Fleet's sidebar and in its chat. */
import type { Html } from "/vendor/effect-ui.js";
import { type actionPress, buttonAttributes } from "/runtime/lib/controls.js";

/** The band's name and its count, inside Leaf's shared `.lf-rows-head` band so folding and
 *  open bands share one heading surface. `id` is its name to what glides the rows, and
 *  Tab passes over it where the arrows of a list with one Tab stop reach it (`walked`).
 *  `act` is a press on all the band holds, at the head's end, whose words give the count. */
export const bandToggle = <M>(
  h: Html.H<M>,
  band: {
    readonly id: string;
    readonly label: string;
    readonly count: number;
    readonly open: boolean;
    readonly readonly?: boolean;
    readonly walked?: boolean;
  },
  toggled: M,
  act: ReturnType<typeof actionPress<M>> | null = null,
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
        .attr("tabindex", band.walked ? "-1" : undefined)
        .on("click", toggled)
        .children(
          h.span.class("lf-row-main lf-fleet-band-label").children(band.label),
          act
            ? null
            : h.span
                .class("lf-row-end lf-fleet-band-count")
                .children(String(band.count)),
        ),
      act,
    );
