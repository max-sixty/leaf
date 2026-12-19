/* Compiled from page_words.ts by build/typescript.mjs; edit that file. */ /* The page's reading of its words (readings/passages.ts): what an element says, what it
   names as its author's words, and the text the page's reading walks. */
import { pageText as readPageText, textNodesUnder } from "/runtime/check-api.js";
import { inlineText } from "/runtime/lib/inline.js";
import { named as namedWith, readAtom, says as saysWith } from "/runtime/widget-api.js";

/** The words `root` says (`says`), the whole page's where no element is given. */
export function says(root          )         {
  return saysWith(readAtom, root ?? document);
}

/** The words `root` names as its author's (`named`), the whole page's where no element
 *  is given: words Leaf or a widget drew are said but named nowhere. */
export function named(root          )         {
  return inlineText(namedWith(readAtom, root ?? document));
}

/** The text of each node the page's reading says under `root` (`textNodesUnder`), in
 *  order. */
export function textUnder(root         )           {
  return textNodesUnder(root).map(({ node }) => node.data);
}

/** The page's whole reading as one text (`pageText`). */
export function pageText()         {
  return readPageText().raw;
}
