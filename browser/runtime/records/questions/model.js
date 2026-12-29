/* Compiled from model.ts by build/typescript.mjs; edit that file. */ /* Whether a question record is answered in words, read from the record alone. The records
   themselves are the page's reading (place.js, `readWork`). */
import { hasSource } from "../../state/work/source.js";


// An agent message's question is answered in words: in its thread, it reads and is
// answered as a message.
export const answeredInWords = (question                                    ) =>
  hasSource(question, "message");
