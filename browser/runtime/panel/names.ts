/* The name Leaf gives a thing in words, for packages (`nameOf`): an element's, the
   page's, a thread's or a question's. Each owner keeps its rule, and the runtime's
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
     each fallback is words the user reads, so a fallback here would change them.

   The name is read through `get`. The page's is its authored title, which the reader
   follows (`authoredTitleAtom`). An element's is read from its authored Source where a
   widget hands that or its id, which the reader follows with the settlements that take
   words off the page and the widget modules' options, or from a drawn element as the
   page stands (readings/addressable-names.js); a question's also
   follows the threads and questions its title reads (`workListTitleWith`). A thread's is
   read off the record the caller hands it. */
import { addressableLabelWith } from "../readings/addressable-names.js";
import { workListTitleWith } from "./work-list-title.js";
import { threadName } from "../records/thread/messages.js";
import { sourceNodeById } from "../state/widget-output.js";
import { authoredTitleAtom, type SourceElement } from "../state/page-source.js";
import type { Inline } from "../lib/inline.js";
import { labelWords } from "../lib/words.js";
import type { AtomRead } from "../base/state-atom.js";
import type { ThreadRecord } from "../records/thread/workflow.js";
import type { Question, Task } from "../state/semantic-application.js";

/** The name Leaf gives `thing`, preserving safe inline markup (`lib/inline.js`), or ""
 *  where it gives none. Accepts a `SourceElement`, an element id string, a live
 *  `Element`, `Document`, `ThreadRecord`, or `Question | Task`. Draw with `drawInline`
 *  or read plain text with `inlineText`. */
export function nameOf(
  get: AtomRead,
  thing:
    | Element
    | Document
    | SourceElement
    | string
    | ThreadRecord
    | Question
    | Task
    | null
    | undefined,
): Inline {
  if (!thing) return "";
  if (typeof thing === "string") {
    return addressableLabelWith(
      get,
      sourceNodeById(get, thing) as SourceElement | undefined,
    );
  }
  if ("tag" in thing && "attrs" in thing && !("nodeType" in thing))
    return addressableLabelWith(get, thing);
  if (!("nodeType" in thing))
    return "msgs" in thing ? threadName(thing) : workListTitleWith(get, thing);
  if (thing.nodeType !== Node.DOCUMENT_NODE)
    return addressableLabelWith(get, thing as Element);
  return thing === document
    ? get(authoredTitleAtom)
    : labelWords((thing as Document).title);
}
