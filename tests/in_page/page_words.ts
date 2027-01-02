/* The page's reading of its words (readings/passages.ts): what an element says, what it
   names as its author's words, and the text the page's reading walks. */
import { pageText as readPageText, textNodesUnder } from "/runtime/check-api.js";
import { inlineText } from "/runtime/lib/inline.js";
import { contentLabel, readAtom, passageText } from "/runtime/leaf.js";

/** The words `root` says (`says`). */
export function says(root: Element): string {
  return passageText(readAtom, root);
}

/** The words `root` names as its author's (`named`): words Leaf or a widget drew are
 *  said but named nowhere. */
export function named(root: Element): string {
  return inlineText(contentLabel(readAtom, root));
}

/** The text of each node the page's reading says under `root` (`textNodesUnder`), in
 *  order. */
export function textUnder(root: Element): string[] {
  return textNodesUnder(root).map(({ node }) => node.data);
}

/** The page's whole reading as one text (`pageText`). */
export function pageText(): string {
  return readPageText().raw;
}
