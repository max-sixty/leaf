/* Compiled from widgets_on_panel.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/widgets/test_on_panel.py does inside the page. */
import {
  agentLayout,
  documentRuntime,
  whenApplicationPresented,
} from "/runtime/check-api.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";

/** Say the page's layout changed, as a page script that moves its DOM does
 *  (lib/widget-events.ts, `layoutChanged`), and wait until every region of the current
 *  reading has presented. */
export async function present()                {
  layoutChanged(document.body);
  await whenApplicationPresented();
}

const noted = new Map                 ();

/** Note each card of `cards` by its key, for `keptCards`. */
export function noteCards(cards           )       {
  noted.clear();
  for (const card of cards)
    if (card instanceof HTMLElement && card.dataset.lfKey)
      noted.set(card.dataset.lfKey, card);
}

/** Whether each card of `cards` is the node `noteCards` noted under its key. */
export function keptCards(cards           )          {
  return cards.every(
    (card) =>
      card instanceof HTMLElement && noted.get(card.dataset.lfKey ?? "") === card,
  );
}

/** Lay On <agent> out as `layout`, the user's choice the page keeps for every page. */
export function layOutOnAgentAs(layout                    )       {
  documentRuntime.registry.set(agentLayout, layout);
}
