/* The words a question's end is shown in. An answer reads in the words the user saw as
   they gave it, which its press logged (`answer.summary`). */
import { inlineWords, leafText } from "../../base/voice.js";

import type { Question } from "../../state/semantic-application.js";

/* How a finished question ended, in the words a Done row and the floating panel show:
   its answer, after a colon so the two never read as one phrase, or that the agent
   dropped it.
   Leaf says what became of what the page asked of the user (base/voice.js); the answer
   itself is the user's value, in the interface's face. */
export function questionEnding(item: Question) {
  if (item.outcome === "dropped") return leafText("Dropped");
  const summary = item.answer?.summary;
  return summary
    ? [leafText("Answered: "), inlineWords(summary)]
    : leafText("Answered");
}
