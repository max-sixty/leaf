/* Compiled from plan.ts by build/typescript.mjs; edit that file. */ /* A step can appear under several headings. The plan shows each occurrence,
 * while a queue that lists a prompt once gives it the first goal's name. */
import { Atom } from "/vendor/effect-ui.js";
import { joinInline,             } from "/runtime/lib/inline.js";
import { nameOf, readWork } from "/runtime/widget-api.js";




export const outline = Atom.make((get) => {
  const { plan } = readWork(get).work;
  const goals = new Map                ();
  const sections                                   = [];
  function recordGoal(step      , title        ) {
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
  const { on_agent, finished } = readWork(get).work;
  const open = new Map                  ();
  const ended = new Map                  ();
  for (const { record, status } of [...on_agent, ...finished]) {
    const done = record.state === "ended";
    const gates = done ? ended : open;
    for (const id of record.gates ?? []) {
      const titles = gates.get(id) ?? [];
      const title = nameOf(get, record);
      titles.push(done ? joinInline([status?.text, title], " · ") : title);
      gates.set(id, titles);
    }
  }
  return { open, ended };
});
