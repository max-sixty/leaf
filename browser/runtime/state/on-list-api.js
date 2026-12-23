/* Compiled from on-list-api.ts by build/typescript.mjs; edit that file. */ /* The On lists' complete selections of questions and tasks, and typed activation,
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



const onListsPart = selectPart((root) => root.effective.on_lists);
export const onListsAtom = onListsPart.atom;

// What waits on the user, as the panel's badge and the tab's title count it: one reading.
const onUserCountPart = selectPart((root) =>
  root.effective.on_lists.phase === "ready"
    ? root.effective.on_lists.on_user.length
    : 0,
);
export const onUserCountAtom = onUserCountPart.atom;

/** A record in the plan, with the steps under it. */














// The plan: each goal, a task of the agent's that other records stand under, with its
// steps in the order the server lists them (src/leaf/records/goals.py). A question a
// pinned revision doesn't hold is left out.
const planPart = selectPart((root)                      => {
  const { byId } = root.effective.work;
  const stepsOf = (record                 ) =>
    "steps" in record ? (record.steps ?? []) : [];
  const goals = [...byId.values()].filter((record) => stepsOf(record).length);
  const under = new Set(goals.flatMap(stepsOf));
  const read = (record                 )           => {
    const steps = stepsOf(record).flatMap((id) => {
      const step = byId.get(id);
      return step ? [read(step)] : [];
    });
    const led =
      "leading" in record && record.leading ? byId.get(record.leading) : undefined;
    const outcome = record.outcome ?? (record.next_actor === null ? "done" : null);
    const kept = steps.filter((step) => step.outcome !== "dropped");
    return {
      record,
      // An answer this tab is sending ends the leading question before the server says
      // what the goal reads next.
      lead: led && led.state !== "ended" ? led : record,
      outcome,
      steps,
      done: kept.filter((step) => step.outcome === "done").length,
      total: kept.length,
      open: outcome === null || steps.some((step) => step.open),
    };
  };
  return goals.filter((goal) => !under.has(goal.id)).map(read);
});
export const planAtom = planPart.atom;


export function createOnListActions({
  arrive,
}

 ) {
  return Object.freeze({
    open(id        ) {
      const reading = readAtom(onListsAtom);
      const item = [...reading.on_user, ...reading.on_agent, ...reading.done].find(
        (candidate) => candidate.id === id,
      );
      return item ? arrive(item) : Promise.resolve(false);
    },
  });
}
