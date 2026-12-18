/* Compiled from render_reactions.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_reactions.py reads inside the page. */
import { visualParts } from "/runtime/check-api.js";
import { shownWindow } from "/runtime/widget-api.js";

/** The band a float may stand in, in viewport terms: the window the page shows over the
 *  columns `float` stands across, from its head to any chrome over those columns, such
 *  as the panel's row under the page column (dom/geometry.ts, `shownWindow`), inside
 *  the gutters. */
export function floatRoom(float         )



  {
  const { left, right } = float.getBoundingClientRect();
  const shown = shownWindow({ across: { left, right } });
  return {
    top: shown.top,
    bottom: shown.bottom,
    right: Math.min(innerWidth, document.body.getBoundingClientRect().right) - 8,
  };
}

/** Move the part `id` of `diagram` down 60px, as the diagram redraws it, and say so to
 *  Leaf with the `lf-layout` its provider declares a change of geometry with. */
export function movePart(diagram         , id        )       {
  const part = visualParts(diagram).find((one) => one.id === id)?.element;
  if (!part) throw new Error(`the diagram has no part ${id}`);
  part.setAttribute(
    "transform",
    `${part.getAttribute("transform") ?? ""} translate(0 60)`,
  );
  diagram.dispatchEvent(
    new CustomEvent("lf-layout", { bubbles: true, composed: true }),
  );
}
