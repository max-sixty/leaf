/* What tests/e2e/browser/widgets/questions-panel.spec.ts does inside the page. */
import { whenApplicationPresented } from "/runtime/check-api.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";

/** Say the page's layout changed, as a page script that moves its DOM does
 *  (lib/widget-events.ts, `layoutChanged`), and wait until every region of the current
 *  reading has presented. */
export async function present(): Promise<void> {
  layoutChanged(document.body);
  await whenApplicationPresented();
}

const noted = new Map<string, Element>();

/** Note each card of `cards` by its key, for `keptCards`. */
export function noteCards(cards: Element[]): void {
  noted.clear();
  for (const card of cards)
    if (card instanceof HTMLElement && card.dataset.lfKey)
      noted.set(card.dataset.lfKey, card);
}

/** Whether each card of `cards` is the node `noteCards` noted under its key. */
export function keptCards(cards: Element[]): boolean {
  return cards.every(
    (card) =>
      card instanceof HTMLElement && noted.get(card.dataset.lfKey ?? "") === card,
  );
}
