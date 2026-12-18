/* Compiled from comment_capture.ts by build/typescript.mjs; edit that file. */ /* What the page's comment capture reads of the user's selection. */
import { anchorForRange, pageRange } from "/runtime/check-api.js";

/** The passage the capture would quote (dom/native-selection.ts, `pageRange`): its
 *  words, or null where it names an element without quoting, and whether it stands
 *  detached from the element that holds it. Null where the selection is a caret or holds
 *  no words. */
export function selectedPassage()                                                     {
  const selection = getSelection();
  if (!selection) return null;
  const range = pageRange(selection);
  const anchor = range.collapsed ? null : anchorForRange(range);
  return anchor && { quote: anchor.quote ?? null, detached: anchor.detached ?? false };
}
