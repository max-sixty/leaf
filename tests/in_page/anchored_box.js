/* Compiled from anchored_box.ts by build/typescript.mjs; edit that file. */ /* The anchored comment box as the overlay stands it (annotation-overlay/floating.ts). */
import { floatingSelections } from "/runtime/annotations/annotation-overlay/check-api.js";

/** The inline edge the anchored comment box stands by (`held`): its words widen it away
 *  from that edge, and the card Send opens keeps it. */
export function heldEdge()                   {
  const box = floatingSelections().find(({ floating }) =>
    floating.matches(".lf-anchored-comment-box"),
  );
  if (!box) throw new Error("no anchored comment box stands on the page");
  return box.edges.left;
}
