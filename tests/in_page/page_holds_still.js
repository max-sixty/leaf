/* Compiled from page_holds_still.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/journeys/page-holds-still/changes.ts stands on its page
   (contributions.ts, `stand`). */
import {             stand } from "../../dev/leaf_dev/in_page/contributions.js";

/** A widget's own action joining Page Map on the element `target`. */
export function joinAction(target        )       {
  const entry        = { key: "action", symbol: "dot", label: "Joining action" };
  stand("joining", target, { entries: [entry] });
}
