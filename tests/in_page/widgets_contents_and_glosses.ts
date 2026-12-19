/* What tests/browser/widgets/test_contents_and_glosses.py reads inside the page. */
import { readAtom, says } from "/runtime/widget-api.js";

/** What `element` says, as a reader of the page's words reads it (`says`): the
 *  passages the page holds, Leaf's own furniture left out. */
export function spoken(element: Element): string {
  return says(readAtom, element);
}
