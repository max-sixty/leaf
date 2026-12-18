/* Compiled from widgets_on_panel.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/widgets/test_on_panel.py does inside the page. */
import {
  agentLayout,
  documentRuntime,
  presentDocument,
  whenApplicationPresented,
} from "/runtime/check-api.js";

/** Present the page's document again, as a change to it asks (state/semantic-state.ts,
 *  `presentDocument`), and wait until every region of the current reading has
 *  presented. */
export async function present()                {
  await presentDocument();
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
