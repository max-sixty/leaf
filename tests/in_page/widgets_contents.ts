/* What tests/e2e/browser/widgets/contents.spec.ts reads inside the page. */
import { readAtom, passageText } from "/runtime/leaf.js";

/** What `element` says, as a reader of the page's words reads it (`says`): the
 *  passages the page holds, Leaf's own furniture left out. */
export function spoken(element: Element): string {
  return passageText(readAtom, element);
}
