/* What the page's comment capture reads of the user's selection. */
import { reading, selectedAnchor, type AnchorReading } from "./anchors.js";

/** What the capture would comment on (`selectedAnchor`), as its anchor names it. Null
 *  where the selection is a caret or holds no words. */
export function selectedPassage(): AnchorReading | null {
  const anchor = selectedAnchor();
  return anchor && reading(anchor);
}
