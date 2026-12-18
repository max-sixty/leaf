/* Compiled from comment_capture.ts by build/typescript.mjs; edit that file. */ /* What the page's comment capture reads of the user's selection. */
import { anchorForRange, pageRange } from "/runtime/check-api.js";

/** The anchor the capture would quote (dom/native-selection.ts, `pageRange`), or null
 *  where the selection is a caret. */
export function selectedAnchor()                                           {
  const selection = getSelection();
  if (!selection) return null;
  const range = pageRange(selection);
  return range.collapsed ? null : anchorForRange(range);
}
