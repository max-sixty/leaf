/* What tests/e2e/browser/controls/previews.spec.ts and its journeys namesake read inside
   the page. */
import {
  chosenGrouping,
  documentRuntime,
  partOver,
  readAtom,
  readPlace,
} from "/runtime/check-api.js";
import { inlineText } from "/runtime/lib/inline.js";

/** Group questions by `grouping`, the user's choice the page keeps for every page. */
export function groupQuestionsBy(grouping: "place" | "kind" | "plan"): void {
  documentRuntime.registry.set(chosenGrouping, grouping);
}

/** The paragraph of the messages `within` shows whose words hold `words`. */
const said = (within: string, words: string) => {
  const paragraph = [...document.querySelectorAll(`${within} .lf-msg-body p`)].find(
    (p) => p.textContent.includes(words),
  );
  if (!paragraph) throw new Error(`no message in ${within} says “${words}”`);
  return paragraph;
};

/** The words of the part of a message, in `within`, that its paragraph holding
 *  `words` stands under (records/thread/placement.ts, `partOver`), or null where it
 *  stands under none still drawn. */
export function partOverWords(within: string, words: string): string | null {
  const over = partOver(readAtom, said(within, words));
  return over?.isConnected ? (over.textContent?.trim() ?? null) : null;
}

/** The words a preview names the place of the paragraph, in `within`, holding `words`
 *  by (annotations/place-preview.ts, `readPlace`), or null where it names none. */
export function placeName(within: string, words: string): string | null {
  const place = readPlace(said(within, words));
  return place ? inlineText(place.name) : null;
}
