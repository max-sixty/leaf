/* The thread opening with the routes anchor travel takes through it
   (features/thread-routes.js), for a test: travel's own steps stand in for `steps`,
   each landing at once unless the test says otherwise, and one navigation supersedes
   the one before, as anchor travel's do (`navigate`). The opening is the document's, so
   what a test attached or opened goes with `end`. */
import { Layer } from "/vendor/effect-ui.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { restrictUserIntent } from "/runtime/dom/user-intent.js";
import { createThreadRoutes } from "/runtime/features/thread-routes.js";
import { createThreadDestinations } from "/runtime/records/thread/destination.js";

export function threadRouter(
  /** @type {any} */ options = {},
  /** @type {any} */ steps = {},
) {
  const opening = createThreadDestinations({
    placeFirst: () => {},
    threadIdsAt: () => [],
    ...options,
  });
  /** @type {AbortController | null} */
  let current = null;
  const navigate = (/** @type {any} */ retained) => {
    current?.abort();
    const own = new AbortController();
    current = own;
    return {
      intent: restrictUserIntent(retained, () => current === own),
      signal: own.signal,
      end() {},
    };
  };
  const routes = createThreadRoutes(opening, {
    navigate,
    travellingTo: () => false,
    arrive: async () => true,
    scrollToThread: async () => true,
    revealThread: async () => true,
    ...steps,
  });
  /** @type {(() => void)[]} */
  const ends = [];
  return {
    ...opening,
    ...routes,
    layer: Layer.merge(opening.layer, routes.layer),
    // The opening's readers, withdrawn as the test ends.
    attachPrimary: (/** @type {any} */ primary) => {
      const detach = opening.attachPrimary(primary);
      ends.push(detach);
      return detach;
    },
    supplyCard: (/** @type {any} */ card) => {
      const withdraw = opening.supplyCard(card);
      ends.push(withdraw);
      return withdraw;
    },
    // Withdraws what the test attached and closes the thread it opened.
    end() {
      const open = opening.drawn(readAtom);
      if (open) opening.release(open.key);
      for (const end of ends.splice(0)) end();
    },
  };
}
