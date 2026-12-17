/* A step can appear under several headings. The plan shows each occurrence,
 * while a queue that lists a prompt once gives it the first goal's name. */
import { Atom } from "/vendor/effect-ui.js";
import { joinInline, type Inline } from "/runtime/lib/inline.js";
import { nameOf, readObligations } from "/runtime/widget-api.js";

export type Work = ReturnType<typeof readObligations>["work"];
export type Step = NonNullable<Work["plan"]>["steps"][number];

export const outline = Atom.make((get) => {
  const { plan } = readObligations(get).work;
  const goals = new Map<string, string>();
  const sections: { goal?: Step; steps: Step[] }[] = [];
  function recordGoal(step: Step, title: string) {
    if (step.item && !goals.has(step.item.id)) goals.set(step.item.id, title);
    for (const child of step.steps) recordGoal(child, title);
  }
  for (const step of plan?.steps ?? []) {
    recordGoal(step, step.item ? "" : (step.title ?? ""));
    if (!step.item) {
      sections.push({ goal: step, steps: [...step.steps] });
    } else {
      let section = sections.at(-1);
      if (!section || section.goal) {
        section = { steps: [] };
        sections.push(section);
      }
      section.steps.push(step);
    }
  }
  return { goals, sections };
});

// An open gate explains why a question waits. Its outcome explains what
// changed when the question came back, even if the task failed.
export const gatingTasks = Atom.make((get) => {
  const { on_agent, finished } = readObligations(get).work;
  const open = new Map<string, Inline[]>();
  const ended = new Map<string, Inline[]>();
  for (const { obligation, status } of [...on_agent, ...finished]) {
    const done = obligation.state === "ended";
    const gates = done ? ended : open;
    for (const id of obligation.gates ?? []) {
      const titles = gates.get(id) ?? [];
      const title = nameOf(get, obligation);
      titles.push(done ? joinInline([status?.text, title], " · ") : title);
      gates.set(id, titles);
    }
  }
  return { open, ended };
});
