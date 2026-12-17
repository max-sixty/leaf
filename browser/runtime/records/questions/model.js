/* Compiled from model.ts by build/typescript.mjs; edit that file. */ /* What a question record says of how it is answered, read from the record and the
   registry alone: the `awaits` its widget declares, and whether it is answered in
   words. The records themselves are the page's reading (place.js, `readWork`). */
import { registry } from "../../state/registry.js";
import { hasSource } from "../../state/questions/source.js";


export const questionEntry = (question                                    ) =>
  question?.source.kind === "widget"
    ? registry[question.source.tag]?.awaits
    : undefined;
// An agent message's question is answered in words: in its thread, it reads and is
// answered as a message.
export const answeredInWords = (question                                    ) =>
  hasSource(question, "message");
