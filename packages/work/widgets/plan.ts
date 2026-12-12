/* A plan can name the same obligation under several goals. Give a queue row its
 * first position in the outline and its top-level goal. */
import { Atom } from "/vendor/effect-ui.js";
import { nameOf, readObligations } from "/runtime/widget-api.js";

export type Work = ReturnType<typeof readObligations>["work"];
type Plan = Work["plan"];
type Step = NonNullable<Plan>["steps"][number];

export function planIndex(plan: Plan) {
  const index = new Map<
    string,
    { group: Step | null; goal: string; position: number }
  >();
  function visit(steps: readonly Step[], group: Step | null) {
    for (const step of steps) {
      if (step.item && !index.has(step.item.id))
        index.set(step.item.id, {
          group,
          goal: group?.title ?? "",
          position: index.size,
        });
      visit(step.steps, group ?? step);
    }
  }
  visit(plan?.steps ?? [], null);
  return index;
}

// A question can be waiting for a reply, for several to-dos, or both.
// Only explicit gates tell us which work holds the question back.
export const gatingTasks = Atom.make((get) => {
  const gates = new Map<string, string[]>();
  for (const { obligation } of readObligations(get).work.agent) {
    for (const id of obligation.gates ?? []) {
      const titles = gates.get(id) ?? [];
      titles.push(nameOf(get, obligation));
      gates.set(id, titles);
    }
  }
  return gates;
});
