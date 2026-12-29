/* Compiled from work-standing.ts by build/typescript.mjs; edit that file. */ /* Standing vocabulary for questions and tasks, read alike by the server and the browser:
   which side a record belongs to (`isTask`), its initial open and ended standing (`on`,
   `ended`), whether a goal waits on one of its steps (`waitsOnStep`), and which work list
   a record's row stands on (`rowList`). */






/** Whether a work record is a task on the agent's side rather than a question. */
export const isTask =                                                           (
  record   ,


                         ) =>
  record.source.kind === "update" || record.source.kind === "task";

/** The standing of something open on `actor`, before anyone is seen at work on it. */
export const on =                  (actor   ) =>
  ({ next_actor: actor, state: "waiting", reason: null, outcome: null })         ;

/** The standing of something that ended with `outcome`. */
export const ended =                       (outcome   ) =>
  ({ next_actor: null, state: "ended", reason: null, outcome })         ;

/** Whether a goal waits on one of its steps, which speaks for it in the lists instead. */
export const waitsOnStep =

 (
  record   ,
)          =>
  record.state === "waiting" && record.leading !== undefined && record.leading !== null;

/** The work list a record's row stands on, or `null` when it is listed on none. */
export const rowList =






 (
  record   ,
)                      => {
  if (record.state === "ended") return "done";
  if (record.next_actor === "user") return "questions";
  if (record.next_actor === "agent" && isTask(record) && !waitsOnStep(record)) {
    return "tasks";
  }
  return null;
};
