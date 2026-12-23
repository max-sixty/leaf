/* The goals the agent's tasks and questions opened under, and the tasks each question
 * waits behind, which the work widgets share. */
import { Atom } from "/vendor/effect-ui.js";
import { joinInline, type Inline } from "/runtime/lib/inline.js";
import { nameOf, readWork } from "/runtime/widget-api.js";

export type Work = ReturnType<typeof readWork>["work"];
export type Step = Work["plan"][number];

// Each record in the plan, by its id, and the name of its goal, which a queue shows
// beside a prompt. A goal's own is empty.
export const goalNames = Atom.make((get) => {
  const names = new Map<string, Inline>();
  const record = (step: Step, goal: Inline) => {
    names.set(step.record.id, goal);
    for (const child of step.steps) record(child, goal);
  };
  for (const goal of readWork(get).work.plan) {
    names.set(goal.record.id, "");
    const name = nameOf(get, goal.record);
    for (const step of goal.steps) record(step, name);
  }
  return names;
});

// An open gate explains why a question waits. Its outcome explains what
// changed when the question came back, even if the task failed.
export const gatingTasks = Atom.make((get) => {
  const { all, work } = readWork(get);
  const endings = new Map(work.finished.map((row) => [row.record.id, row.status]));
  const open = new Map<string, Inline[]>();
  const ended = new Map<string, Inline[]>();
  for (const record of all) {
    if (!("gates" in record)) continue;
    const done = record.state === "ended";
    const gates = done ? ended : open;
    for (const id of record.gates ?? []) {
      const titles = gates.get(id) ?? [];
      const title = nameOf(get, record);
      titles.push(
        done ? joinInline([endings.get(record.id)?.text, title], " · ") : title,
      );
      gates.set(id, titles);
    }
  }
  return { open, ended };
});
