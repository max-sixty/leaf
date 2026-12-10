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
     each fallback is words the user reads, so a fallback here would change them.

   The name is read through `get`: an element's and the page's are read from the page,
   so the reader follows the page as it is presented (`presentDocument`), and an
   element's from its words, so it follows the settlements that take words off the page
   too; an obligation's also follows the threads and obligations its title reads
   (`queueTitleWith`). A thread's is read off the record the caller hands it. */
import { addressableLabelWith } from "../readings/addressable-names.js";
import { queueTitleWith } from "./queue-title.js";
import { authoredTitle } from "../base/tab-title.js";
import { threadName } from "../records/thread/messages.js";
import { documentChangesAtom } from "../state/semantic-state.js";
import { sourceNodeById } from "../state/widget-output.js";
import { sourceText } from "../readings/authored-tree.js";
import type { SourceElement } from "../state/page-source.js";
import { labelWords } from "../lib/words.js";
import type { AtomRead } from "../base/state-atom.js";
import type { ThreadRecord } from "../records/thread/workflow.js";
import type { ObligationRecord } from "../state/semantic-application.js";

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

const sourceHeadingText = (node: SourceElement): string => {
  for (const child of node.children) {
    if (typeof child === "string") continue;
    if (
      HEADING_TAGS.has(child.tag) ||
      child.tag === "legend" ||
      child.tag === "figcaption"
    )
      return sourceText(child).trim();
    if (child.tag === "header" || child.tag === "hgroup") {
      const nested = sourceHeadingText(child);
      if (nested) return nested;
    }
  }
  return "";
};

const sourceName = (get: AtomRead, node: SourceElement): string => {
  const labelledBy = node.attrs["aria-labelledby"]?.trim();
  if (labelledBy) {
    const parts = labelledBy
      .split(/\s+/)
      .map((ref) => sourceNodeById(get, ref, node.scope) as SourceElement | undefined)
      .filter((found): found is SourceElement => Boolean(found))
      .map((found) => sourceText(found).trim())
      .filter(Boolean);
    if (parts.length) return labelWords(parts.join(" "));
  }
  const direct =
    node.attrs["aria-label"]?.trim() ||
    node.attrs.label?.trim() ||
    node.attrs.title?.trim() ||
    (HEADING_TAGS.has(node.tag) ? sourceText(node).trim() : "") ||
    sourceHeadingText(node);
  return direct ? labelWords(direct) : "";
};

/** The name Leaf gives `thing` in words, or "" where it gives none. Accepts a `SourceElement`,
 *  an element id string, a live `Element`, `Document`, `ThreadRecord`, or `ObligationRecord`. */
export function nameOf(
  get: AtomRead,
  thing:
    | Element
    | Document
    | SourceElement
    | string
    | ThreadRecord
    | ObligationRecord
    | null
    | undefined,
) {
  if (!thing) return "";
  if (typeof thing === "string") {
    const src = sourceNodeById(get, thing) as SourceElement | undefined;
    return src ? sourceName(get, src) : "";
  }
  if ("tag" in thing && "attrs" in thing && !("nodeType" in thing))
    return sourceName(get, thing);
  if (!("nodeType" in thing))
    return "msgs" in thing ? threadName(thing) : queueTitleWith(get, thing);
  if (thing.nodeType !== Node.DOCUMENT_NODE)
    return addressableLabelWith(get, thing as Element);
  get(documentChangesAtom);
  return authoredTitle(thing as Document);
}
