/* What an item on On Me or On <agent> offers and what a row calls it. The server selects
 * the On lists (`served_state.on_lists`) and the application publisher places this tab's sends
 * against them. A question is answered only through its source, a widget's own
 * controls or a reply in its thread, so no row offers a control of Leaf's own to end
 * it. Every row names a question or task and carries it (`record`), which says
 * where the item stands. */
import { agentSays, saidBy } from "../base/voice.js";
import type { Immutable } from "../base/snapshot.js";
import type { Question } from "./questions/source.js";
import type { CurrentOnListItem } from "./semantic-application.js";

// An On list's name, for whoever it is on: the user's On Me, or On <agent>. A list's
// name is in title case, as On Claude is; a sentence about what waits on the user says
// `me` ("Nothing waiting on me").
/** @param whom `me`, or the agent's name */
export const onList = (whom: string) => (whom === "me" ? "On Me" : `On ${whom}`);

// What an On list says while it lists nothing, by the reading's `phase`: that nothing
// waits on whoever it is on once the server's reading is in, else that the list can't
// be had while the server is offline or is still loading, as Threads says of its list.
// On Me's words are its empty view's, `m` pressed over it, and what the live region says
// of a reading that empties it (host/semantic-news.js).
/** @param whom `me`, or the agent's name */
export const emptyOnList = (phase: string, whom: string) =>
  phase === "ready"
    ? `Nothing waiting on ${whom}`
    : phase === "offline"
      ? `${onList(whom)} is unavailable while the server is offline`
      : `Loading ${onList(whom)}…`;
export const NOTHING_ON_ME = emptyOnList("ready", "me");

// Whether a list item asks something of the user, whose row draws its question's
// prompt and the controls that answer or complete it. A task is answered by a reply or
// a version, or by the user sending again.
export const asksQuestion = <T extends Immutable<CurrentOnListItem>>(
  item: T,
): item is T & { kind: "question"; record: Question } => item.kind === "question";

// What a row names its item as: a question; a task the agent promised; an update's task
// handed back to the user, one to send again; or one the agent owes, a reply when it
// stands in a thread, else an answer the agent writes into the page.
export const itemNoun = (item: Immutable<CurrentOnListItem>) =>
  item.kind === "question"
    ? "question"
    : item.record.source.kind === "promise"
      ? "task"
      : item.owner === "user"
        ? "resend"
        : item.thread !== null
          ? "reply"
          : "answer";

// How a finished list item other than a question the page asked ended, in the words its
// row says: a reply the agent sent, or a promise's outcome. A widget's
// question says its own ending (records/questions/answer.js). The agent's own reply and
// the end it gave its own promise are its acts, in its voice; Leaf says how anything
// else on the user's list ended (base/voice.js).
const OUTCOMES = Object.freeze({ done: "Done", failed: "Failed", dropped: "Dropped" });
export const itemOutcome = (item: Immutable<CurrentOnListItem>) =>
  item.record.source.kind === "update"
    ? agentSays("Answered")
    : saidBy(
        item.owner === "agent" ? "agent" : "leaf",
        OUTCOMES[item.record.outcome ?? "done"],
      );

// When a finished list item ended, and the detail its ending gave: the agent's end of
// a promise, or the answer's own time.
export const itemEnding = ({ record }: Immutable<CurrentOnListItem>) =>
  Object.freeze({
    ended: (record.end ?? record.answer)?.event?.ts ?? null,
    detail: record.end?.detail ?? null,
  });
