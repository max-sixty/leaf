/* What tests/journeys/test_page_holds_still.py stands on its page (contributions.ts,
   `stand`). */
import { type Entry, stand } from "../../dev/leaf_dev/in_page/contributions.js";

/** A widget's own action joining Page Map on the element `target`. */
export function joinAction(target: string): void {
  const entry: Entry = { key: "action", symbol: "dot", label: "Joining action" };
  stand("joining", target, { entries: [entry] });
}
