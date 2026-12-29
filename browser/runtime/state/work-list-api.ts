/* The work lists' complete selections of questions and tasks, shared by core and
   packages.

   The application publisher alone derives membership. This boundary selects its
   immutable lists and correlates workflow context, without folding events or
   keeping another state. A row is named by its record's id, which no other row of any
   list shares. */
import { selectPart } from "./semantic-state.js";
import type { Question, Task } from "./work/source.js";
import { Atom } from "/vendor/effect-ui.js";
import { isTask } from "../lib/work-standing.js";

const workListsPart = selectPart((root) => root.effective.work_lists);
export const workListsAtom = workListsPart.atom;
export type WorkLists = Atom.Type<typeof workListsAtom>;
// What waits on the user, as the panel's badge and the tab's title count it: one reading.
const questionsCountPart = selectPart((root) =>
  root.effective.work_lists.phase === "ready"
    ? root.effective.work_lists.questions.length
    : 0,
);
export const questionsCountAtom = questionsCountPart.atom;

/** A record in the plan, with the steps under it. */
export type PlanStep = Readonly<{
  record: Question | Task;
  /** The record it stands where: on an open goal the one speaking for it, else its own. */
  lead: Question | Task;
  /** How it ended, or null while it is open. A question whose thread was resolved with
   *  no answer waits on nobody, so it reads done. */
  outcome: Task["outcome"];
  steps: readonly PlanStep[];
  /** Its own steps that ended done, of those not dropped. */
  done: number;
  total: number;
  /** Whether it or anything under it is still open. */
  open: boolean;
}>;
/** A record as the plan reads it, over `steps`, the records under it. */
export function planStep(
  record: Question | Task,
  steps: readonly PlanStep[] = [],
  led?: Question | Task,
): PlanStep {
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
}
// The plan: each goal, a task of the agent's that other records stand under, with its
// steps in the order the server lists them (`goalSteps` in
// server/records/goals.ts). A question a pinned revision doesn't hold is left
// out.
const planPart = selectPart((root): readonly PlanStep[] => {
  const { byId } = root.effective.work;
  const stepsOf = (record: Question | Task) =>
    "steps" in record ? (record.steps ?? []) : [];
  const goals = [...byId.values()].filter((record) => stepsOf(record).length);
  const under = new Set(goals.flatMap(stepsOf));
  const read = (record: Question | Task): PlanStep =>
    planStep(
      record,
      stepsOf(record).flatMap((id) => {
        const step = byId.get(id);
        return step ? [read(step)] : [];
      }),
      "leading" in record && record.leading ? byId.get(record.leading) : undefined,
    );
  return goals.filter((goal) => !under.has(goal.id)).map(read);
});
export const planAtom = planPart.atom;
/** Each record of the plan by its id, with the goal it stands under. */
export const planIndexAtom = Atom.make((get) => {
  const index = new Map<string, { step: PlanStep; goal: PlanStep | null }>();
  const file = (step: PlanStep, goal: PlanStep | null) => {
    index.set(step.record.id, { step, goal });
    for (const under of step.steps) file(under, step);
  };
  for (const goal of get(planAtom)) file(goal, null);
  return index;
});

export type CurrentWorkListItem = WorkLists["questions"][number];
/** The row of a record that stands on no list, as a goal waiting on its step does. */
export const unlistedItem = (record: Question | Task) =>
  ({
    kind: isTask(record) ? "task" : "question",
    id: record.id,
    owner: isTask(record) ? "agent" : "user",
    subject: { kind: "page" },
    thread: record.thread,
    also: [],
    workflow: null,
    record,
  }) as CurrentWorkListItem;
