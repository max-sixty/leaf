/* Compiled from anchored_box.ts by build/typescript.mjs; edit that file. */ /* The anchored comment box as the overlay stands it (annotation-overlay/floating.ts). */
import { floatingSelections } from "/runtime/annotations/annotation-overlay/check-api.js";
import { bringBackSurfaceOf } from "/runtime/check-api.js";

/** The inline edge the anchored comment box stands by (`held`): its words widen it away
 *  from that edge, and the card Send opens keeps it. */
export function heldEdge()                   {
  const box = floatingSelections().find(({ floating }) =>
    floating.matches(".lf-anchored-comment-box"),
  );
  if (!box) throw new Error("no anchored comment box stands on the page");
  return box.edges.left;
}

/** Bring the surface holding `node` back into the window at once, as Resume writing does
 *  for the anchored comment box (readings/off-flow.ts, `bringBackSurfaceOf`). */
export function bringBack(node         )       {
  bringBackSurfaceOf(node, "instant");
}
