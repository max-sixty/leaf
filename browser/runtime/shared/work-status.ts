/* Work status vocabulary for questions and tasks, read alike by the server and the browser. */
import type {
  ServedOutcome,
  ServedQuestion,
  ServedWorkflow,
} from "../../types/contract.js";

/** Whether a work record is a task on the agent's side rather than a question. */
export const isTask = <T extends { readonly source: { readonly kind: string } }>(
  record: T,
): record is T & { readonly source: { readonly kind: "update" | "task" } } =>
  record.source.kind === "update" || record.source.kind === "task";

/** The status of something open on `actor`, before anyone is seen at work on it. */
export const on = (actor: ServedQuestion["next_actor"]) =>
  ({ next_actor: actor, state: "waiting", reason: null, outcome: null }) as const;

/** The status of something that ended with `outcome`. */
export const ended = (outcome: NonNullable<ServedOutcome>) =>
  ({ next_actor: null, state: "ended", reason: null, outcome }) as const;

/** The task an update the user handed over opens, while the agent owes it a move: `source`
 * is the input's id, which is the task's id too, and `subject` the thread or widget it
 * stands on. The browser draws it before the server has read the gesture, and the server
 * writes over it what the log says since. */
export const updateTask = (
  source: string,
  subject: ServedWorkflow["subject"],
  thread: string | null,
  message: string | null,
) => ({
  id: source,
  source: { kind: "update" as const, id: source, subject },
  thread,
  message,
  prompt: { text: null, target: subject.id },
  answer: null,
  end: null,
  ...on("agent"),
  delivered: false,
  workflow: null,
});

/** Whether a record is an agent message's question, which is answered in words: in its
 * thread, it reads and is answered as a message. */
export const answeredInWords = <
  T extends { readonly source: { readonly kind: string } },
>(
  record: T,
): record is T & { readonly source: { readonly kind: "message" } } =>
  record.source.kind === "message";

/** The views of a list of records: all, those waiting on the user, and those still open. */
export const collection = <
  T extends Readonly<{
    readonly next_actor: ServedQuestion["next_actor"];
    readonly state: string;
  }>,
>(
  records: readonly T[],
) => ({
  all: records,
  user: records.filter((record) => record.next_actor === "user"),
  unanswered: records.filter((record) => record.state !== "ended"),
});

/** Whether a goal waits on one of its steps, which speaks for it in the lists instead. */
export const waitsOnStep = (
  record: Readonly<{ readonly state: string; readonly leading?: unknown }>,
): boolean =>
  record.state === "waiting" && record.leading !== undefined && record.leading !== null;

/** The work list a record's row stands on, or `null` when it is listed on none. */
export const rowList = (
  record: Readonly<{
    readonly state: string;
    readonly next_actor: ServedQuestion["next_actor"];
    readonly source: Readonly<{ readonly kind: string }>;
    readonly leading?: unknown;
  }>,
): "done" | "questions" | "tasks" | null => {
  if (record.state === "ended") return "done";
  if (record.next_actor === "user") return "questions";
  if (record.next_actor === "agent" && isTask(record) && !waitsOnStep(record)) {
    return "tasks";
  }
  return null;
};
