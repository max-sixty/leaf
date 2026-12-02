/* The name Leaf gives a thing in words, for packages (`nameOf`): an element's, the
   page's, a thread's or an obligation's. Each owner keeps its rule, and the runtime's
   surfaces call the owner; this module only chooses among them by what it is handed, so
   a widget names any of these as Leaf does without knowing which rule names it.

   Two decisions, each with the alternative a later change might reach for:

   - A comment's anchor is not a kind `nameOf` takes. Its words are its place and the
     words it quotes, read in its thread's `about`, so a caller passes a second argument
     only an anchor reads and must know it holds an anchor to pass it. Folding it in
     would put that rule under this name behind an option; `anchorLabel` stays its
     own function.
   - An element with no name gets "", not the word for its kind. Callers fall back
     differently (the kind word, "the" and the word, the page's title, nothing), and
     each fallback is words the user reads, so a fallback here would change them. */
import { addressableLabel } from "../readings/addressable-names.js";
import { queueTitle } from "./queue-title.js";
import { authoredTitle } from "../base/tab-title.js";
import { threadName } from "../records/thread/messages.js";
import type { ThreadRecord } from "../records/thread/workflow.js";
import type { ObligationRecord } from "../state/semantic-application.js";

/** The name Leaf gives `thing` in words, or "" where it gives none. */
export function nameOf(
  thing: Element | Document | ThreadRecord | ObligationRecord | null | undefined,
) {
  if (!thing) return "";
  if ("nodeType" in thing)
    return thing.nodeType === Node.DOCUMENT_NODE
      ? authoredTitle(thing as Document)
      : addressableLabel(thing as Element);
  return "msgs" in thing ? threadName(thing) : queueTitle(thing);
}
