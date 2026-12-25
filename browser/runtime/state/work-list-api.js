/* Compiled from work-list-api.ts by build/typescript.mjs; edit that file. */ /* The work lists' complete selections of questions and tasks, and typed activation,
   shared by core and packages.

   The application publisher alone derives membership. This boundary selects its
   immutable lists and correlates workflow context, without folding events or
   keeping another state. A row is named by its record's id, which no other row of any
   list shares; activation resolves that id against the current reading, so a stale
   row cannot revive an old route. A question is answered only through its source,
   so no list action answers one. Navigation is supplied once by the existing Questions
   walk. */
import { selectPart } from "./semantic-state.js";
import { readAtom } from "../base/state-atom.js";



const workListsPart = selectPart((root) => root.effective.work_lists);
export const workListsAtom = workListsPart.atom;

// What waits on the user, as the panel's badge and the tab's title count it: one reading.
const questionsCountPart = selectPart((root) =>
  root.effective.work_lists.phase === "ready"
    ? root.effective.work_lists.questions.length
    : 0,
);
export const questionsCountAtom = questionsCountPart.atom;

/** A record in the plan, with the steps under it. */














// The plan: each goal, a task of the agent's that other records stand under, with its
// steps in the order the server lists them (`goalSteps` in
// server/records/tasks-workflows.ts). A question a pinned revision doesn't hold is left
// out.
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


export function createWorkListActions({
  arrive,
}

 ) {
  return Object.freeze({
    open(id        ) {
      const reading = readAtom(workListsAtom);
      const item = [...reading.questions, ...reading.tasks, ...reading.done].find(
        (candidate) => candidate.id === id,
      );
      return item ? arrive(item) : Promise.resolve(false);
    },
  });
}
