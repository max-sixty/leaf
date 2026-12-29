/* Compiled from answer.ts by build/typescript.mjs; edit that file. */ /* What Leaf calls a question, and the words its end is shown in. An answer reads in the
   words the user saw as they gave it, which its press logged (`answer.says`). */
import { capitalized } from "../../lib/words.js";
import { widgetWord } from "../../lib/element-word.js";
import { kindWord } from "../../readings/addressable-names.js";
import { addressableAt } from "../thread/messages.js";
import { answeredInWords } from "./model.js";
import { inlineWords, leafSays } from "../../base/voice.js";



/* What Questions' By kind groups call a question on the user's list: a widget's own
   word (readings/addressable-names.js, `kindWord`), so lf-options reads Options and a
   suggestion its kind of change. */
export function questionWord(item          ) {
  if (answeredInWords(item)) return "Reply";
  const { tag, id } = item.source;
  const element = addressableAt(id);
  return capitalized(element ? kindWord(element) : widgetWord(tag));
}

/* How a finished question ended, in the words a Done row and the floating panel show:
   its answer, after a colon so the two never read as one phrase, or that the agent
   dropped it.
   Leaf says what became of what the page asked of the user (base/voice.js); the answer
   itself is the user's value, in the interface's face. */
export function questionEnding(item          ) {
  if (item.outcome === "dropped") return leafSays("Dropped");
  const says = item.answer?.says;
  return says ? [leafSays("Answered: "), inlineWords(says)] : leafSays("Answered");
}
