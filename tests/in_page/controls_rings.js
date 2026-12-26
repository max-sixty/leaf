/* Compiled from controls_rings.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/controls/rings.spec.ts reads inside the page. */
import { ringBox } from "/runtime/check-api.js";

/** The outline the face `field` names for its ring (dom/focus-box.ts, `ringBox`) draws on
 *  its `::after`: its style and width. Read off the computed style, since under forced
 *  colors the ring's ink is the system's, which `rings_drawn` can't tell from any
 *  other outline. */
export function ringOutline(field         )                                   {
  const after = getComputedStyle(ringBox(field), "::after");
  return { style: after.outlineStyle, width: after.outlineWidth };
}
