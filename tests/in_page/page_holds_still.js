/* Compiled from page_holds_still.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/journeys/page-holds-still/ stands on its page (contributions.ts,
   `stand`) and reads of it. */
import { readingLine as runtimeReadingLine } from "/runtime/check-api.js";
import {             stand } from "../../dev/in_page/contributions.js";

/** A widget's own action joining Page Map on the element `target`. */
export function joinAction(target        )       {
  const entry        = { key: "action", symbol: "dot", label: "Joining action" };
  stand("joining", target, { entries: [entry] });
}

/** Where the runtime takes the reader to read when nothing they hold marks their place:
 *  a quarter down what the page shows, which chrome covering the window's foot raises. */
export const readingLine = ()         => runtimeReadingLine();
