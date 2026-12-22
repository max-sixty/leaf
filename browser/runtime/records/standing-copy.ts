/* The reader's place on the copy of the page its host showed before the runtime loaded
   (`standing_copy` in src/leaf/serving/revision_delivery.py), carried onto the page the
   root draws in that copy's place (document-root.js, `mountDocument`).

   A reader scrolls, selects words and opens disclosures while a phone is still loading
   the runtime, and the root draws every node anew, so nothing the browser does by itself
   carries those across: scroll anchoring needs a node both pages hold, and a selection
   goes with its nodes. Each is named by the nearest element with an id, which the root
   draws from the same source: the block a quarter of the way down the window by its id,
   an end of the selection by its element's id and how many letters come before it, and a
   disclosure by its own. A page scrolled nowhere stays at its top, and a selection whose
   words the page draws differently is let go. Focus on a link isn't carried, so Tab
   starts again from the top.

   Rejected: having the root adopt the copy's nodes (Effect UI's `HtmlHydrate`), which
   leaves nothing to carry, but needs the build to write a marker round every component
   the runtime will draw, in the order it draws them. */
import { pageScroller, moveScrollerBy } from "../dom/scrolling.js";
import {
  clearSelection,
  selectEnds,
  type SelectionEnd,
} from "../dom/native-selection.js";
import { holdingElement, isElement } from "../lib/shadow-tree.js";
import { elementById } from "../readings/passages.js";

type WordsPlace = Readonly<{ id: string; letters: number }>;

const placeOf = (node: Node | null, offset: number): WordsPlace | null => {
  const holder = node && holdingElement(node)?.closest("[id]");
  if (!holder) return null;
  const before = document.createRange();
  before.setStart(holder, 0);
  before.setEnd(node, offset);
  return { id: holder.id, letters: before.toString().length };
};

const endAt = ({ id, letters }: WordsPlace): SelectionEnd | null => {
  const holder = elementById(id);
  if (!holder) return null;
  const texts = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT);
  let left = letters;
  for (let text = texts.nextNode(); text; text = texts.nextNode()) {
    const { length } = text as Text;
    if (length >= left) return [text, left];
    left -= length;
  }
  return null;
};

/** Reads where the reader is on `copy`, the nodes the host showed, and returns the step
 *  that puts them there once those nodes have gone and the page stands in their place. */
export function leaveCopy(copy: readonly Node[]): () => void {
  const named = copy
    .filter((node) => isElement(node) && !(node instanceof HTMLTemplateElement))
    .flatMap((node) => [
      ...((node as Element).id ? [node as Element] : []),
      ...(node as Element).querySelectorAll("[id]"),
    ]);
  let block: { id: string; top: number } | null = null;
  if (named.length && pageScroller.scrollTop > 0)
    for (const element of named) {
      const { top, height } = element.getBoundingClientRect();
      if (height && top <= window.innerHeight / 4) block = { id: element.id, top };
    }
  const opened = named.filter(
    (node) => node instanceof HTMLDetailsElement && node.open,
  );
  const selection = named.length ? getSelection() : null;
  const words = selection && !selection.isCollapsed ? String(selection) : "";
  const anchor = words ? placeOf(selection!.anchorNode, selection!.anchorOffset) : null;
  const focus = words ? placeOf(selection!.focusNode, selection!.focusOffset) : null;

  return () => {
    for (const { id } of opened) {
      const details = elementById(id);
      if (details instanceof HTMLDetailsElement && !details.open) details.open = true;
    }
    const drawn = block && elementById(block.id)?.getBoundingClientRect();
    if (block && drawn?.height) moveScrollerBy(pageScroller, drawn.top - block.top);
    const from = anchor && endAt(anchor);
    const to = focus && endAt(focus);
    if (!from || !to) return;
    selectEnds(from, to);
    if (String(getSelection()) !== words) clearSelection(getSelection());
  };
}
