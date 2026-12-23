/* The reader's place on the copy of the page its host showed before the runtime loaded
   (worker/standing-copy.mjs), carried onto the page the root draws in that copy's place
   (document-root.js, `mountDocument`).

   A reader scrolls, selects words and opens disclosures while a phone is still loading
   the runtime, and the root draws every node anew, so nothing the browser does by itself
   carries those across: scroll anchoring needs a node both pages hold, and a selection
   and focus go with their nodes. The copy holds the markup the page's Source was read
   from, so the two trees pair element by element (`pairSources`), and the page's
   element is the one drawn from that Source. A page scrolled nowhere stays at its top,
   and a selection is let go where the page draws other words before one of its ends.

   Rejected: having the root adopt the copy's nodes (Effect UI's `HtmlHydrate`), which
   leaves nothing to carry, but needs the build to write a marker round every component
   the runtime will draw, in the order it draws them. */
import { drawnFrom } from "../base/ui-marks.js";
import { getService } from "../base/document-context.js";
import { browserScrolls } from "../dom/arrivals.js";
import { focusDestination } from "../dom/focus.js";
import { selectEnds, type SelectionEnd } from "../dom/native-selection.js";
import { chosenSince, pageScroller, scrollChoices } from "../dom/scrolling.js";
import { inputCount, UserInputs } from "../dom/user-inputs.js";
import { sizeObserver } from "../lib/frame-pass.js";
import { holdingElement } from "../lib/shadow-tree.js";
import { afterPresentation, whenArrived } from "../readings/presentation.js";
import { carriersOf, edgeAt } from "../readings/scroll-containers.js";
import { holdPlaceOf, readingAt } from "../readings/user-place.js";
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
// into the nearest element around it that the page draws too, where the letters before
// it are the same.
const pointOnPage = (
  node: Node,
  offset: number,
  onPage: Match,
): SelectionEnd | null => {
  // Where the browser's Select All ends.
  if (node === document.body) return [node, offset && node.childNodes.length];
  for (let from = holdingElement(node); from; from = from.parentElement) {
    const to = onPage(from);
    if (!to) continue;
    const before = document.createRange();
    before.setStart(from, 0);
    before.setEnd(node, offset);
    let left = String(before);
    const texts = document.createTreeWalker(to, NodeFilter.SHOW_TEXT);
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      const { data } = text as Text;
      if (data.startsWith(left)) return [text, left.length];
      if (!left.startsWith(data)) return null;
      left = left.slice(data.length);
    }
    return null;
  }
  return null;
};

// Keeps `place` at `top` until the page has arrived, or the reader acts: a widget that
// draws once its code or its own page arrives, such as a sample, resizes the page above
// them, and WebKit has no scroll anchoring to answer it.
const keepPlace = (place: Element | Range, top: number) => {
  const inputs = inputCount();
  const choices = scrollChoices();
  const carriers = [...carriersOf(place)];
  const hold = holdPlaceOf(place, top);
  hold();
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
  if (!copied.length) return () => undefined;
  const elements = copied.flatMap((element) => [
    element,
    ...element.querySelectorAll("*"),
  ]);
  const scrolled = elements
    .filter(({ scrollTop, scrollLeft }) => scrollTop || scrollLeft)
    .map((element) => [element, element.scrollLeft, element.scrollTop] as const);
  // The page already stands beside the copy, so each place is found on it here.
  const onPage = matching(copied);
  const reading = pageScroller.scrollTop > 0 ? readingAt(document.body) : null;
  let top = reading && edgeAt(reading, "top");
  let place: Element | Range | undefined;
  if (reading instanceof Range) {
    const at = pointOnPage(reading.endContainer, reading.endOffset, onPage);
    if (at) {
      place = document.createRange();
      place.setEnd(...at);
      place.setStart(at[0], Math.max(0, at[1] - 1));
    }
  }
  // The nearest element the page draws too, around words it draws differently.
  for (
    let near =
      reading instanceof Range ? holdingElement(reading.endContainer) : reading;
    near && !place;
    near = near.parentElement
  ) {
    place = onPage(near);
    top = edgeAt(near, "top");
  }
  const selection = getSelection();
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection ?? {};
  const selected = selection && !selection.isCollapsed;
  const { activeElement } = document;

  return () => {
    const { changed } = getService(UserInputs);
    for (const node of elements) {
      if (!(node instanceof HTMLDetailsElement)) continue;
      const details = onPage(node);
      if (!(details instanceof HTMLDetailsElement)) continue;
      if (node.open === Object.hasOwn(drawnFrom(details)!.attrs, "open")) continue;
      details.open = node.open;
      changed.add(details);
    }
    for (const [element, left, top] of scrolled)
      onPage(element)?.scrollTo({ left, top, behavior: "instant" });
    if (place) keepPlace(place, top!);
    const link = activeElement && onPage(activeElement);
    if (link) focusDestination(link, "return");
    // Read here, since Select All can end on the body, whose nodes have now changed.
    const from = selected && pointOnPage(anchorNode!, anchorOffset!, onPage);
    const to = selected && pointOnPage(focusNode!, focusOffset!, onPage);
    if (from && to) selectEnds(from, to);
  };
}
