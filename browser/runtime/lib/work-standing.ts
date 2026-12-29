/* Standing vocabulary for questions and tasks, read alike by the server and the browser:
   which side a record belongs to (`isTask`), its initial open and ended standing (`on`,
   `ended`), whether a goal waits on one of its steps (`waitsOnStep`), and which work list
   a record's row stands on (`rowList`). */

type Actor = "user" | "agent" | null;
type EndOutcome = "done" | "failed" | "dropped";
type WorkListName = "done" | "questions" | "tasks";
type TaskSource = { readonly source: { readonly kind: "update" | "task" } };

/** Whether a work record is a task on the agent's side rather than a question. */
export const isTask = <T extends { readonly source: { readonly kind: string } }>(
  record: T,
): record is [Extract<T, TaskSource>] extends [never]
  ? T & TaskSource
  : Extract<T, TaskSource> =>
  record.source.kind === "update" || record.source.kind === "task";

/** The standing of something open on `actor`, before anyone is seen at work on it. */
export const on = <A extends Actor>(actor: A) =>
  ({ next_actor: actor, state: "waiting", reason: null, outcome: null }) as const;

/** The standing of something that ended with `outcome`. */
export const ended = <O extends EndOutcome>(outcome: O) =>
  ({ next_actor: null, state: "ended", reason: null, outcome }) as const;

/** Whether a goal waits on one of its steps, which speaks for it in the lists instead. */
export const waitsOnStep = <
  T extends Readonly<{ readonly state: string; readonly leading?: unknown }>,
>(
  record: T,
): boolean =>
  record.state === "waiting" && record.leading !== undefined && record.leading !== null;

/** The work list a record's row stands on, or `null` when it is listed on none. */
export const rowList = <
  T extends Readonly<{
    readonly state: string;
    readonly next_actor: Actor;
    readonly source: Readonly<{ readonly kind: string }>;
    readonly leading?: unknown;
  }>,
>(
  record: T,
): WorkListName | null => {
  if (record.state === "ended") return "done";
  if (record.next_actor === "user") return "questions";
  if (record.next_actor === "agent" && isTask(record) && !waitsOnStep(record)) {
    return "tasks";
  }
  return null;
};
