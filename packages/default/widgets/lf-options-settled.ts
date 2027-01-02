/* A settled options group's disclosure row, and a settled playground's: one line naming
 * the outcome, which opens and closes the group's options in place. It names only the outcome: its disclosure
 * marker already says the alternatives are inside. The user chose this over a
 * right-aligned count of the options. While the version diff is on, a Δ count says how
 * many of the group's parts changed, so a change can't hide behind the collapse.
 *
 * The row wears a button's role and `aria-expanded`, so Leaf answers its keys as it
 * does every disclosure's (extending-leaf.md, "Commands and keyboard routes"). It is a span rather
 * than a button so its words stay selectable in WebKit (`selectableAttributes`). */
import type { Html } from "/vendor/effect-ui.js";
import { selectableAttributes } from "/runtime/lib/controls.js";
import { renderInline, joinInline, type Inline } from "/runtime/lib/inline.js";

// `dir="auto"` passes over a `bdi`, so the names say which way the row reads.
const SETTLED: Inline = [{ tag: "bdi", children: ["Settled: "] }];

export const SettledRow = <Msg>(
  h: Html.H<Msg>,
  {
    open,
    names,
    changes,
    controls,
    toggled,
  }: {
    open: boolean;
    names: readonly Inline[];
    changes: number;
    controls: readonly string[];
    toggled: Msg;
  },
) =>
  h.span
    .attrs(selectableAttributes("button", "lf-settled", "fold"))
    .attr("tabindex", "0")
    .attr("part", open ? "cell settled open" : "cell settled")
    .attr("aria-expanded", open ? "true" : "false")
    .attr("aria-controls", controls.join(" ") || undefined)
    .on("click", toggled)
    .children(
      h.span
        .attr("data-lf-gen", "1")
        .attr("data-lf-said", "")
        .attr("dir", "auto")
        .children(
          names.length
            ? renderInline(h, joinInline([SETTLED, joinInline(names, ", ")], ""))
            : "Settled",
        ),
      changes ? h.span.class("lf-settled-diff lf-tag").children(`Δ${changes}`) : null,
    );
