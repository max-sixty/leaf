/* Compiled from drafts_reading_place.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/drafts/reading-place.spec.ts reads inside the page. */
import { seenRect, shownBox } from "/runtime/check-api.js";

/** How much of `node` the user sees (dom/geometry.ts, `seenRect`): the height they see,
 *  and whether that is the whole of the box it shows as, to a pixel; null where they see
 *  none of it. */
export function seen(node         )                                            {
  const shown = seenRect(node, new Map());
  if (!shown) return null;
  const box = shownBox(node);
  return {
    height: shown.bottom - shown.top,
    whole: shown.top <= box.top + 1 && shown.bottom >= box.bottom - 1,
  };
}
