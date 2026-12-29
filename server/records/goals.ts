/**
 * Goal hierarchy (`parent_task`, `goalSteps`, `goalLeads`, and `waitsOnStep`).
 *
 * Pure TypeScript folds over event logs, questions, and task records.
 */
import { getOrInsert } from "../platform/util";
import type { LfElementRecord } from "../source/html";
import { GOAL_ATTRIBUTE } from "../source/registry";
import type { EventRecord } from "./events";
import { type AdmissionFinding, makeFinding } from "./findings";
import type { QuestionRecord } from "./questions";
import { type WorkRecord, leading } from "./standing";
import { type TaskReading, opensOwnTask } from "./tasks";

export const parentTaskError = (
  event: Readonly<Record<string, unknown>>,
  log: TaskReading,
): AdmissionFinding | null => {
  const parent = event["parent_task"];
  if (parent === undefined || parent === null) return null;
  if (log.ownTasks.some((task) => task.id === parent)) return null;
  return makeFinding("unknown-parent-task", { parent });
};

export const goalSteps = (
  events: ReadonlyArray<EventRecord>,
  questions: ReadonlyArray<QuestionRecord>,
  widgets: ReadonlyMap<string, LfElementRecord>,
): Map<string, Array<string>> => {
  const asked = new Map<string, Array<string>>();
  const named: Array<readonly [string, string]> = [];

  for (const question of questions) {
    const source = question.source;
    let message = question.message;
    if (source.kind === "message") {
      message = source.id;
    } else {
      const goal = widgets.get(source.id)?.attrs[GOAL_ATTRIBUTE];
      if (goal !== undefined && goal.length > 0) {
        named.push([goal, question.id]);
        continue;
      }
    }
    if (message !== null) {
      getOrInsert(asked, message, () => []).push(question.id);
    }
  }

  const steps = new Map<string, Array<string>>();
  for (const event of events) {
    if (event.parent_task !== undefined) {
      const list = getOrInsert(steps, event.parent_task, () => []);
      if (opensOwnTask(event)) list.push(event.id);
      const fromMsg = asked.get(event.id);
      if (fromMsg !== undefined) list.push(...fromMsg);
    }
  }
  for (const [goal, questionId] of named) {
    getOrInsert(steps, goal, () => []).push(questionId);
  }
  return steps;
};

/**
 * The id of the record under each open goal that speaks for it, for each one
 * that doesn't speak for itself.
 */
export const goalLeads = (
  steps: ReadonlyMap<string, ReadonlyArray<string>>,
  records: ReadonlyArray<WorkRecord>,
): Map<string, string> => {
  const speaks = new Map<string, WorkRecord>();
  for (const record of records) speaks.set(record.id, record);
  const leads = new Map<string, string>();
  const visited = new Set<string>();

  const visit = (goal: string): void => {
    if (visited.has(goal)) return;
    visited.add(goal);
    const under = steps.get(goal);
    if (under === undefined) return;
    for (const child of under) {
      if (steps.has(child)) visit(child);
    }
    const own = speaks.get(goal);
    const candidates: Array<WorkRecord> = [];
    if (own !== undefined) candidates.push(own);
    for (const each of under) {
      const candidate = speaks.get(each);
      if (candidate !== undefined) candidates.push(candidate);
    }
    const lead = leading(candidates);
    if (lead === null) return;
    speaks.set(goal, lead);
    if (own !== undefined && lead !== own) leads.set(goal, lead.id);
  };

  for (const goal of steps.keys()) visit(goal);
  return leads;
};

export const waitsOnStep = (
  record: Readonly<{ readonly state: string; readonly leading?: unknown }>,
): boolean =>
  record.state === "waiting" && record.leading !== undefined && record.leading !== null;
