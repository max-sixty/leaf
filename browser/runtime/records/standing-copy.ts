/* The reader's place on the copy of the page its host showed before the runtime loaded
   (worker/standing-copy.mjs), carried onto the page the root draws in that copy's place
   (document-root.js, `mountDocument`).

   A reader scrolls, selects words and opens disclosures while a phone is still loading
   the runtime, and the root draws every node anew, so nothing the browser does by itself
   carries those across: scroll anchoring needs a node both pages hold, and a selection
   and focus go with their nodes. The copy holds the markup the page's Source was read
   from, so the two trees pair element by element (`pairSources`), and the page's
   element is the one drawn from that Source. A page scrolled nowhere stays at its top,
   and a selection whose words the page draws differently is let go.

   Rejected: having the root adopt the copy's nodes (Effect UI's `HtmlHydrate`), which
   leaves nothing to carry, but needs the build to write a marker round every component
   the runtime will draw, in the order it draws them. */
import { drawnFrom } from "../base/ui-marks.js";
import { getService } from "../base/document-context.js";
import { browserScrolls } from "../dom/arrivals.js";
import { focusDestination } from "../dom/focus.js";
import {
  clearSelection,
  selectEnds,
  type SelectionEnd,
} from "../dom/native-selection.js";
import { chosenSince, pageScroller, scrollChoices } from "../dom/scrolling.js";
import { inputCount, UserInputs } from "../dom/user-inputs.js";
import { sizeObserver } from "../lib/frame-pass.js";
import { holdingElement } from "../lib/shadow-tree.js";
import { afterPresentation, whenArrived } from "../readings/presentation.js";
import { carriersOf, edgeAt } from "../readings/scroll-containers.js";
import { holdPlaceOf, readingAt, returnPlace } from "../readings/user-place.js";
import type { SourceElement, SourceNode } from "../state/page-source.js";

type Match = (element: Element) => Element | undefined;

// Finds the page's element for each element the copy holds.
function matching(copied: readonly Element[]): Match {
  const copyOf = new Map<SourceElement, Element>();
  const pairSources = (elements: Iterable<Element>, nodes: readonly SourceNode[]) => {
    const shown = [...elements].filter(({ localName }) => localName !== "script");
    const sources = nodes.filter(
      (node) => typeof node !== "string" && node.tag !== "script",
    ) as SourceElement[];
    sources.forEach((source, at) => {
      const element = shown[at];
      if (!element) return;
      copyOf.set(source, element);
      pairSources(element.children, source.children);
    });
  };
  pairSources(
    copied,
    [...document.body.children].flatMap((element) => drawnFrom(element) ?? []),
  );
  const onPage = new Map<Element, Element>();
  for (const element of document.body.querySelectorAll("*")) {
    const source = drawnFrom(element);
    const copy = source && copyOf.get(source);
    if (copy) onPage.set(copy, element);
  }
  return (element) => onPage.get(element);
}

// The point in the page's words where a point in the copy's stands: as many letters
// into the nearest element around it that the page draws too.
const pointOnPage = (
  node: Node,
  offset: number,
  onPage: Match,
): SelectionEnd | null => {
  for (let from = holdingElement(node); from; from = from.parentElement) {
    const to = onPage(from);
    if (!to) continue;
    const before = document.createRange();
    before.setStart(from, 0);
    before.setEnd(node, offset);
    let left = before.toString().length;
    const texts = document.createTreeWalker(to, NodeFilter.SHOW_TEXT);
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      const { length } = text as Text;
      if (length >= left) return [text, left];
      left -= length;
    }
    return null;
  }
  return null;
};

// Keeps `place` where it stands until the page has arrived, or the reader acts: a widget
// that draws once its code or its own page arrives, such as a sample, resizes the page
// above them, and WebKit has no scroll anchoring to answer it.
const keepPlace = (place: Element | Range) => {
  const inputs = inputCount();
  const choices = scrollChoices();
  const carriers = [...carriersOf(place)];
  const hold = holdPlaceOf(place);
  const resized = sizeObserver(() => {
    if (
      inputCount() !== inputs ||
      carriers.some((box) => browserScrolls(box) || chosenSince(box, choices))
    )
      resized.disconnect();
    else hold();
  });
  resized.observe(document.body);
  void afterPresentation(() => undefined)
    .then(whenArrived)
    .then(() => resized.disconnect());
};

/** Reads where the reader is on the copy `copied` tops, and returns the step that puts
 *  them there once those nodes have gone and the page stands in their place. */
export function leaveCopy(copied: readonly Element[]): () => void {
  const elements = copied.flatMap((element) => [
    element,
    ...element.querySelectorAll("*"),
  ]);
  const scrolled = elements
    .filter(({ scrollTop, scrollLeft }) => scrollTop || scrollLeft)
    .map((element) => [element, element.scrollLeft, element.scrollTop] as const);
  const reading = pageScroller.scrollTop > 0 ? readingAt(document.body) : null;
  const top = reading && edgeAt(reading, "top");
  // A range collapses as its words leave the document.
  const letter =
    reading instanceof Range
      ? ([reading.endContainer, reading.endOffset] as const)
      : null;
  const selection = getSelection();
  const words = selection && !selection.isCollapsed ? String(selection) : "";
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection ?? {};
  const { activeElement } = document;

  return () => {
    if (!elements.length) return;
    const onPage = matching(copied);
    const { changed } = getService(UserInputs);
    for (const node of elements) {
      const details = node instanceof HTMLDetailsElement && onPage(node);
      if (!(details instanceof HTMLDetailsElement)) continue;
      const { open } = node as HTMLDetailsElement;
      if (details.open === open) continue;
      details.open = open;
      changed.add(details);
    }
    for (const [element, left, top] of scrolled)
      onPage(element)?.scrollTo({ left, top, behavior: "instant" });
    let place: Element | Range | null | undefined =
      reading instanceof Element ? onPage(reading) : null;
    const at = letter && pointOnPage(...letter, onPage);
    if (at) {
      place = document.createRange();
      place.setEnd(...at);
      place.setStart(at[0], Math.max(0, at[1] - 1));
    }
    if (place) {
      returnPlace(place, top!);
      keepPlace(place);
    }
    const link = activeElement && onPage(activeElement);
    if (link) focusDestination(link, "return");
    if (!words) return;
    const from = pointOnPage(anchorNode!, anchorOffset!, onPage);
    const to = pointOnPage(focusNode!, focusOffset!, onPage);
    if (!from || !to) return;
    selectEnds(from, to);
    if (String(getSelection()) !== words) clearSelection(getSelection());
  };
}
