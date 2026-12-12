/* Compiled from plan.ts by build/typescript.mjs; edit that file. */ /* A step can appear under several headings. The plan shows each occurrence,
 * while a queue that lists a prompt once gives it the first goal's name. */
import { Atom } from "/vendor/effect-ui.js";
import { nameOf, readObligations } from "/runtime/widget-api.js";




export const outline = Atom.make((get) => {
  const { plan } = readObligations(get).work;
  const goals = new Map                ();
  const sections                                   = [];
  function add(section                           , step      ) {
    section.steps.push(step);
    if (step.item && !goals.has(step.item.id))
      goals.set(step.item.id, section.goal?.title ?? "");
    for (const child of step.steps) add(section, child);
  }
  for (const step of plan?.steps ?? []) {
    if (!step.item) {
      const section = { goal: step, steps: [] };
      sections.push(section);
      for (const child of step.steps) add(section, child);
    } else {
      let section = sections.at(-1);
      if (!section || section.goal) {
        section = { steps: [] };
        sections.push(section);
      }
      add(section, step);
    }
  }
  return { goals, sections };
});

// An open gate explains why a question waits. Its outcome explains what
// changed when the question came back, even if the task failed.
export const gatingTasks = Atom.make((get) => {
  const { agent, finished } = readObligations(get).work;
  const open = new Map                  ();
  const ended = new Map                  ();
  for (const { obligation, status } of [...agent, ...finished]) {
    const done = obligation.state === "done";
    const gates = done ? ended : open;
    for (const id of obligation.gates ?? []) {
      const titles = gates.get(id) ?? [];
      const title = nameOf(get, obligation);
      titles.push(done ? `${status?.text} · ${title}` : title);
      gates.set(id, titles);
    }
  }
  return { open, ended };
});
