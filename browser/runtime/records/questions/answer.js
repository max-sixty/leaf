/* Compiled from answer.ts by build/typescript.mjs; edit that file. */ /* The words a question's end is shown in. An answer reads in the words the user saw as
   they gave it, which its press logged (`answer.summary`). */
import { inlineWords, leafSays } from "../../base/voice.js";



/* How a finished question ended, in the words a Done row and the floating panel show:
   its answer, after a colon so the two never read as one phrase, or that the agent
   dropped it.
   Leaf says what became of what the page asked of the user (base/voice.js); the answer
   itself is the user's value, in the interface's face. */
export function questionEnding(item          ) {
  if (item.outcome === "dropped") return leafSays("Dropped");
  const summary = item.answer?.summary;
  return summary
    ? [leafSays("Answered: "), inlineWords(summary)]
    : leafSays("Answered");
}
