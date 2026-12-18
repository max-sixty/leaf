/* Compiled from comment_capture.ts by build/typescript.mjs; edit that file. */ /* What the page's comment capture reads of the user's selection. */
import { reading, selectedAnchor,                    } from "./anchors.js";

/** What the capture would comment on (`selectedAnchor`), as its anchor names it. Null
 *  where the selection is a caret or holds no words. */
export function selectedPassage()                       {
  const anchor = selectedAnchor();
  return anchor && reading(anchor);
}
