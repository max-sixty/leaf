/* What an item in Questions or Tasks offers and what a row calls it. The server selects
 * the work lists (server/records/activity.ts, `workLists`) and the application
 * publisher places this tab's sends against them. A question is answered only through
 * its source, a widget's own controls or a reply in its thread, so no row offers a
 * control of Leaf's own to end it. Every row names a question or task and carries it
 * (`record`), which says where the item stands. */
import { agentText, saidBy } from "../base/voice.js";
import type { Immutable } from "../base/snapshot.js";
import type { Question } from "./work/source.js";
import type { CurrentWorkListItem } from "./semantic-application.js";

// The work lists' names, by whose move their items are.
export const WORK_LIST_NAMES = Object.freeze({
  user: "Questions",
  agent: "Tasks",
} as const);
export type WorkListOwner = keyof typeof WORK_LIST_NAMES;

// What a work list says while it lists nothing, by the reading's `phase`: that nothing
// waits on whoever it is on, or while the page holds no reading, that the list couldn't
// be loaded, as Threads says of its list.
// Questions' words are its empty view's, `q` pressed over it, and what the live region
// says of a reading that empties it (host/live-announcements.js).
export const emptyWorkList = (phase: string, owner: WorkListOwner) =>
  phase === "ready"
    ? `No ${WORK_LIST_NAMES[owner].toLowerCase()}`
    : `${WORK_LIST_NAMES[owner]} couldn’t be loaded`;
export const NO_QUESTIONS = emptyWorkList("ready", "user");

// Whether a list item asks something of the user, whose row draws its question's
// prompt and the controls that answer or complete it. A task is answered by a reply or
// a version, or by the user sending again.
export const asksQuestion = <T extends Immutable<CurrentWorkListItem>>(
  item: T,
): item is T & { kind: "question"; record: Question } => item.kind === "question";

// What a row names its item as: a question; a task the agent opened itself or a button
// gave it, which goes by its own words; an update's task handed back to the user, one to
// send again; or one the agent owes, a reply when it stands in a thread, else an answer
// the agent writes into the page.
export const itemNoun = (item: Immutable<CurrentWorkListItem>) =>
  item.kind === "question"
    ? "question"
    : item.record.source.kind === "task"
      ? "task"
      : item.owner === "user"
        ? "resend"
        : item.thread !== null
          ? "reply"
          : item.record.prompt.text
            ? "task"
            : "answer";

// How a finished list item other than a question the page asked ended, in the words its
// row says: a reply the agent sent, or an own task's outcome. A widget's
// question says its own ending (records/questions/answer.js). The agent's own reply and
// the end it gave its own task are its acts, in its voice; Leaf says how anything
// else on the user's list ended (base/voice.js).
const OUTCOMES = Object.freeze({ done: "Done", failed: "Failed", dropped: "Dropped" });
export const itemOutcome = (item: Immutable<CurrentWorkListItem>) =>
  item.record.source.kind === "update" && item.record.thread !== null
    ? agentText("Answered")
    : saidBy(
        item.owner === "agent" ? "agent" : "leaf",
        OUTCOMES[item.record.outcome ?? "done"],
      );

// When a finished list item ended, and the detail its ending gave: the agent's end of
// its own task, or the answer's own time.
export const itemEnding = ({ record }: Immutable<CurrentWorkListItem>) =>
  Object.freeze({
    ended: (record.end ?? record.answer)?.event?.ts ?? null,
    detail: record.end?.detail ?? null,
  });
