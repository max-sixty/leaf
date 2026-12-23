/* The reader's place on the copy of the page its host showed before the runtime loaded
   (`standing_copy` in src/leaf/serving/revision_delivery.py), carried onto the page the
   root draws in that copy's place (document-root.js, `mountDocument`).

   A reader scrolls, selects words and opens disclosures while a phone is still loading
   the runtime, and the root draws every node anew, so nothing the browser does by itself
   carries those across: scroll anchoring needs a node both pages hold, and a selection
   and focus go with their nodes. The root draws the same source the copy holds, so an
   element of the copy is the page's element of the same tag at the same count
   (`matching`). A page scrolled nowhere stays at its top, and a selection whose words
   the page draws differently is let go.

   Rejected: having the root adopt the copy's nodes (Effect UI's `HtmlHydrate`), which
   leaves nothing to carry, but needs the build to write a marker round every component
   the runtime will draw, in the order it draws them. */
import { drawnFrom } from "../base/ui-marks.js";
import { getService } from "../base/document-context.js";
import { focusDestination } from "../dom/focus.js";
import {
  clearSelection,
  selectEnds,
  type SelectionEnd,
} from "../dom/native-selection.js";
import { moveScrollerBy, pageScroller } from "../dom/scrolling.js";
import { UserInputs } from "../dom/user-inputs.js";
import { holdingElement, isElement } from "../lib/shadow-tree.js";

const byTag = (elements: Iterable<Element>) =>
  Map.groupBy(elements, (element) => element.localName);

// Finds the page's element for each of the copy's, or null where a widget draws more or
// fewer elements of that tag than its author wrote.
function matching(copied: readonly Element[]) {
  const copy = byTag(copied);
  const page = byTag(
    [...document.body.querySelectorAll("*")].filter((element) => drawnFrom(element)),
  );
  return (element: Element) => {
    const from = copy.get(element.localName) ?? [];
    const to = page.get(element.localName) ?? [];
    return (from.length === to.length && to[from.indexOf(element)]) || null;
  };
}

// A selection's end as the element holding it and how many letters come before it there.
type WordsPlace = Readonly<{ holder: Element; letters: number }>;

const placeOf = (node: Node | null, offset: number): WordsPlace | null => {
  const holder = node && holdingElement(node);
  if (!holder) return null;
  const before = document.createRange();
  before.setStart(holder, 0);
  before.setEnd(node, offset);
  return { holder, letters: before.toString().length };
};

const endAt = (holder: Element | null, letters: number): SelectionEnd | null => {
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
  const copied = copy
    .filter((node) => isElement(node) && !(node instanceof HTMLTemplateElement))
    .flatMap((node) => [node as Element, ...(node as Element).querySelectorAll("*")]);
  if (!copied.length) return () => {};
  // What stands a quarter of the way down the window, and what holds it.
  const above: { element: Element; top: number }[] = [];
  if (pageScroller.scrollTop > 0)
    for (const element of copied) {
      const { top, height } = element.getBoundingClientRect();
      if (height && top <= window.innerHeight / 4) above.push({ element, top });
    }
  const selection = getSelection();
  const words = selection && !selection.isCollapsed ? String(selection) : "";
  const anchor = words ? placeOf(selection!.anchorNode, selection!.anchorOffset) : null;
  const focus = words ? placeOf(selection!.focusNode, selection!.focusOffset) : null;
  const { activeElement } = document;

  return () => {
    const onPage = matching(copied);
    const { changed } = getService(UserInputs);
    for (const node of copied) {
      const details = node instanceof HTMLDetailsElement && onPage(node);
      if (!(details instanceof HTMLDetailsElement)) continue;
      const { open } = node as HTMLDetailsElement;
      if (details.open === open) continue;
      details.open = open;
      changed.add(details);
    }
    for (const { element, top } of above.toReversed()) {
      const drawn = onPage(element)?.getBoundingClientRect();
      if (!drawn?.height) continue;
      moveScrollerBy(pageScroller, drawn.top - top);
      break;
    }
    const focused = activeElement && copied.includes(activeElement);
    const link = focused ? onPage(activeElement) : null;
    if (link) focusDestination(link, "return");
    const from = anchor && endAt(onPage(anchor.holder), anchor.letters);
    const to = focus && endAt(onPage(focus.holder), focus.letters);
    if (!from || !to) return;
    selectEnds(from, to);
    if (String(getSelection()) !== words) clearSelection(getSelection());
  };
}
