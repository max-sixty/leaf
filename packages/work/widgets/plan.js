/* Compiled from plan.ts by build/typescript.mjs; edit that file. */ /* The goals the agent's tasks and questions opened under, and the tasks each question
 * waits behind, which the work widgets share. */
import { Atom } from "/vendor/effect-ui.js";
import { inlineText, joinInline,             } from "/runtime/lib/inline.js";
import { stepStatus,                 } from "/runtime/lib/status-mark.js";
import { nameOf, readWork, sourceById } from "/runtime/widget-api.js";








/** Secondary context label for a question prompt (widget label, goal, or thread title). */
export function questionContext(
  get         ,
  item      ,
  goals                             ,
  topics                                    ,
)                {
  const namePlain = inlineText(nameOf(get, item));
  const label = item.source.kind === "widget" ? nameOf(get, item.source.id) : "";
  const context                =
    (inlineText(label) !== namePlain && label) ||
    goals.get(item.id) ||
    (item.thread ? (topics.get(item.thread) ?? null) : null) ||
    null;
  return context && inlineText(context) !== namePlain ? context : null;
}

/** Shared view model for a task row in `lf-agent-work` and `lf-open-items`. */
export function describeTaskRow(get         , row         ) {
  const { record: item, question, status } = row;
  const { id, thread, source, state, outcome, reason } = item;
  const subject = "subject" in source ? source.subject : source;
  const title = nameOf(get, item);
  const running = state === "running" && reason === null;
  const summary = taskSummary(row);
  const standing             = stepStatus({ outcome, lead: item });
  return {
    id,
    title,
    // Only the current answer has words. Earlier updates to the same widget
    // and a pending answer without an event have no attributable value.
    answer: question?.source.kind === "widget" ? (question.answer?.says ?? "") : "",
    detail: inlineText(summary.detail) === inlineText(title) ? null : summary.detail,
    status: summary.status,
    voice: status?.voice,
    standing,
    tone: running
      ? ("active"         )
      : outcome === "failed"
        ? ("failed"         )
        : reason || state === "stalled" || state === "on_hold"
          ? ("held"         )
          : undefined,
    time: running ? item.start?.ts : (item.end ?? item.answer)?.event?.ts,
    thread,
    message: item.answer?.event?.id ?? item.message,
    linked:
      thread !== null ||
      (subject.kind !== "page" && Boolean(sourceById(get, subject.id))),
  };
}

/** Action label for a prompt waiting on the user. */
export const promptAction = (source                           ) =>
  source.kind === "message"
    ? "Reply"
    : source.kind === "update"
      ? "Send it again"
      : "Answer";

/** Whether an unanswered record is a widget question waiting on the agent. */
export const isWaitingWidget = (item      ) =>
  item.source.kind === "widget" && item.next_actor === "agent";

/** Status and detail for a task row; an `on_hold` task leads with `"On hold"` and
 *  keeps its status text in `detail` only when the task carries a detail of its own. */
export const taskSummary = (row         ) =>
  row.record.state === "on_hold"
    ? {
        status: "On hold",
        detail: "detail" in row.record && row.record.detail ? row.status?.text : null,
      }
    : {
        status: row.status?.text,
        detail: row.detail,
      };

// Each record in the plan, by its id, and the name of its goal, which a queue shows
// beside a prompt. A goal's own is empty.
export const goalNames = Atom.make((get) => {
  const names = new Map                ();
  const record = (step      , goal        ) => {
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
  const open = new Map                  ();
  const ended = new Map                  ();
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
