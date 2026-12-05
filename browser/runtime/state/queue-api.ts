/* Complete obligation selections and typed activation, shared by core and packages.

   The application publisher alone derives membership. This boundary selects its
   immutable lists and correlates workflow context, without folding events or
   keeping another state. A row is named by its record's id, which no other row of any
   list shares; activation resolves that id against the current reading, so a stale
   row cannot revive an old route. An obligation is answered only through its source,
   so no list action answers one. Navigation is supplied once by the existing queue
   walk. */
import { selectPart } from "./semantic-state.js";
import { readAtom } from "../base/state-atom.js";
import type { Atom } from "/vendor/effect-ui.js";

const queuesPart = selectPart((root) => root.effective.queues);
export const queuesAtom = queuesPart.atom;
export type Queues = Atom.Type<typeof queuesAtom>;
// What waits on the user, as the panel's badge and the tab's title count it: one reading.
const onUserCountPart = selectPart((root) =>
  root.effective.queues.phase === "ready" ? root.effective.queues.on_user.length : 0,
);
export const onUserCountAtom = onUserCountPart.atom;
const planPart = selectPart((root) => root.effective.plan);
export const planAtom = planPart.atom;

export type CurrentQueueItem = Queues["on_user"][number];
export function createQueueActions({
  arrive,
}: {
  arrive: (item: CurrentQueueItem) => Promise<boolean | undefined>;
}) {
  return Object.freeze({
    open(id: string) {
      const reading = readAtom(queuesAtom);
      const item = [...reading.on_user, ...reading.on_agent, ...reading.done].find(
        (candidate) => candidate.id === id,
      );
      return item ? arrive(item) : Promise.resolve(false);
    },
  });
}
