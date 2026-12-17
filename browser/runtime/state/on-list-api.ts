/* The On lists' complete selections of questions and tasks, and typed activation,
   shared by core and packages.

   The application publisher alone derives membership. This boundary selects its
   immutable lists and correlates workflow context, without folding events or
   keeping another state. A row is named by its record's id, which no other row of any
   list shares; activation resolves that id against the current reading, so a stale
   row cannot revive an old route. A question is answered only through its source,
   so no list action answers one. Navigation is supplied once by the existing On Me
   walk. */
import { selectPart } from "./semantic-state.js";
import { readAtom } from "../base/state-atom.js";
import type { Atom } from "/vendor/effect-ui.js";

const onListsPart = selectPart((root) => root.effective.on_lists);
export const onListsAtom = onListsPart.atom;
export type OnLists = Atom.Type<typeof onListsAtom>;
// What waits on the user, as the panel's badge and the tab's title count it: one reading.
const onUserCountPart = selectPart((root) =>
  root.effective.on_lists.phase === "ready"
    ? root.effective.on_lists.on_user.length
    : 0,
);
export const onUserCountAtom = onUserCountPart.atom;
const planPart = selectPart((root) => root.effective.plan);
export const planAtom = planPart.atom;

export type CurrentOnListItem = OnLists["on_user"][number];
export function createOnListActions({
  arrive,
}: {
  arrive: (item: CurrentOnListItem) => Promise<boolean | undefined>;
}) {
  return Object.freeze({
    open(id: string) {
      const reading = readAtom(onListsAtom);
      const item = [...reading.on_user, ...reading.on_agent, ...reading.done].find(
        (candidate) => candidate.id === id,
      );
      return item ? arrive(item) : Promise.resolve(false);
    },
  });
}
