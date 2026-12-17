/* How many of a set of questions and tasks are still open and whose turn each is, in the
   words `lf-tally` shows and `lf-deck`'s bar repeats, so no two widgets count one queue
   differently. `tally` takes the records Leaf serves, the page's or a region's
   (`readWork`), and reads each one's `state` and `next_actor`; `tallyWords` words
   its count, naming the agent as the page does (`agentName`).

   The open ones split by the server's next actor. Those waiting on the user, which Next
   On Me walks (`readWork(get).user`), are "left to answer". Those whose next actor is
   the agent, such as a question the user commented on and whose reply the agent owes
   (`questions.discussed`), are counted under the agent's name, as its On list names
   it (`agentName`): "7 left to answer", "2 left to answer · 1 on Claude", "1 on Claude".
   So the words say something is the user's to answer exactly when Next On Me is
   enabled. A thread widget's question in a resolved thread is open with no next
   actor, so it counts on neither side, and a set of only such ones reads "1 open". An
   earlier tally counted every open question as to answer and read "1 of 8 to answer"
   beside a disabled Next On Me once the last one went to the agent. The words name no total:
   "4 of 5 to answer" beside the deck's cards read as the fifth card's position. */
import type { ServedQuestion, ServedTask } from "../../types/contract.js";

type Standing = Pick<ServedQuestion | ServedTask, "state" | "next_actor">;

export function tally(
  held: readonly Standing[],
  user?: readonly Standing[],
) {
  const open = held.filter((item) => item.state !== "ended");
  return {
    onUser: user
      ? user.length
      : open.filter((item) => item.next_actor === "user").length,
    onAgent: open.filter((item) => item.next_actor === "agent").length,
    open: open.length,
    total: held.length,
  };
}

// The count's words, or that none is open.
export function tallyWords(
  { onUser, onAgent, open, total }: ReturnType<typeof tally>,
  agent: string,
) {
  if (onUser && onAgent) return `${onUser} left to answer · ${onAgent} on ${agent}`;
  if (onUser) return `${onUser} left to answer`;
  if (!total) return "Nothing to answer";
  if (onAgent) return `${onAgent} on ${agent}`;
  if (open) return `${open} open`;
  return total === 1 ? "Answered" : `All ${total} answered`;
}
