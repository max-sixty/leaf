/* What tests/journeys/test_render_threads.py reads inside the page. */
import { readAtom, settledAway } from "/runtime/check-api.js";

/** Whether a decision emptied `element` (readings/passages.ts, `settledAway`): every
 *  child a retired slot or Leaf's own apparatus, with no words of its own left. */
export function emptiedByDecision(element: Element): boolean {
  return settledAway(readAtom, element);
}
