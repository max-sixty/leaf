/* Whether a question record is answered in words, read from the record alone. The records
   themselves are the page's reading (place.js, `readWork`). */
import { hasSource } from "../../state/work/source.js";
import type { Question, Task } from "../../state/semantic-application.js";

// An agent message's question is answered in words: in its thread, it reads and is
// answered as a message.
export const answeredInWords = (question: Question | Task | null | undefined) =>
  hasSource(question, "message");
