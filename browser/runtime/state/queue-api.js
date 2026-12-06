/* Compiled from queue-api.ts by build/typescript.mjs; edit that file. */ /* Complete obligation selections and typed activation, shared by core and packages.

   The application publisher alone derives membership. This boundary selects its
   immutable lists and correlates workflow context, without folding events or
   keeping another state. A row is named by its record's id, which no other row of any
   list shares; activation resolves that id against the current reading, so a stale
   row cannot revive an old route. An obligation is answered only through its source,
   so no list action answers one. Navigation is supplied once by the existing queue
   walk. */
import { applicationState, selectEffective, selectPart } from "./semantic-state.js";
import { readAtom } from "../base/state-atom.js";


// On Me, On <agent> and Done, each a list of rows.
export const queuesAtom = applicationState.queues;

// What waits on the user, as the panel's badge and the tab's title count it: one reading.
const onUserCountPart = selectEffective(({ queues }) =>
  queues.phase === "ready" ? queues.on_user.length : 0,
);
export const onUserCountAtom = onUserCountPart.atom;
// The agent's plan in force, as the server read it (`plans.plan_reading`).
const planPart = selectPart((root) =>
  root.phase === "ready" ? (root.authoritative?.browser.plan ?? null) : null,
);
export const planAtom = planPart.atom;


export function createQueueActions({
  arrive,
}

 ) {
  return Object.freeze({
    open(id        ) {
      const reading = readAtom(queuesAtom);
      const item = [...reading.on_user, ...reading.on_agent, ...reading.done].find(
        (candidate) => candidate.id === id,
      );
      return item ? arrive(item) : Promise.resolve(false);
    },
  });
}
