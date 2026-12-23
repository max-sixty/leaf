/* Compiled from standing-copy.ts by build/typescript.mjs; edit that file. */ /* The reader's place on the copy of the page its host showed before the runtime loaded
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

} from "../dom/native-selection.js";
import { moveScrollerBy, pageScroller } from "../dom/scrolling.js";
import { inputCount, UserInputs } from "../dom/user-inputs.js";
import { holdingElement, isElement } from "../lib/shadow-tree.js";
import { afterPresentation, whenArrived } from "../readings/presentation.js";
import { holdPlaceOf } from "../readings/user-place.js";

const byTag = (elements                   ) =>
  Map.groupBy(elements, (element) => element.localName);

// Finds the page's element for each of the copy's, or null where a widget draws more or
// fewer elements of that tag than its author wrote.
function matching(copied                    )        {
  const copy = byTag(copied);
  const page = byTag(
    [...document.body.querySelectorAll("*")].filter((element) => drawnFrom(element)),
  );
  return (element) => {
    const from = copy.get(element.localName) ?? [];
    const to = page.get(element.localName) ?? [];
    return (from.length === to.length && to[from.indexOf(element)]) || null;
  };
}



// Where a selection's end in the copy stands on the page: as many letters into the
// nearest element around it that the page draws too.
const endOnPage = (node      , offset        , onPage       )                      => {
  for (let from = holdingElement(node); from; from = from.parentElement) {
    const to = onPage(from);
    if (!to) continue;
    const before = document.createRange();
    before.setStart(from, 0);
    before.setEnd(node, offset);
    let left = before.toString().length;
    const texts = document.createTreeWalker(to, NodeFilter.SHOW_TEXT);
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      const { length } = text        ;
      if (length >= left) return [text, left];
      left -= length;
    }
    return null;
  }
  return null;
};

// Keeps what the reader reads in place until the page has arrived, unless they act: a
// widget that draws once its code or its own page arrives, such as a sample, resizes the
// page above them, and WebKit has no scroll anchoring to answer it.
const keepPlace = (element         ) => {
  const inputs = inputCount();
  const hold = holdPlaceOf(element);
  const watching = new ResizeObserver(() => {
    if (inputCount() === inputs) hold();
  });
  watching.observe(document.body);
  void afterPresentation(() => undefined)
    .then(whenArrived)
    .then(() => watching.disconnect());
};

/** Reads where the reader is on `copy`, the nodes the host showed, and returns the step
 *  that puts them there once those nodes have gone and the page stands in their place. */
export function leaveCopy(copy                 )             {
  const copied = copy
    .filter((node) => isElement(node) && !(node instanceof HTMLTemplateElement))
    .flatMap((node) => [node           , ...(node           ).querySelectorAll("*")]);
  if (!copied.length) return () => {};
  // What stands a quarter of the way down the window, and what holds it.
  const above                                      = [];
  if (pageScroller.scrollTop > 0)
    for (const element of copied) {
      const { top, height } = element.getBoundingClientRect();
      if (height && top <= window.innerHeight / 4 && element.checkVisibility())
        above.push({ element, top });
    }
  const selection = getSelection();
  const words = selection && !selection.isCollapsed ? String(selection) : "";
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection ?? {};
  const { activeElement } = document;

  return () => {
    const onPage = matching(copied);
    const { changed } = getService(UserInputs);
    for (const node of copied) {
      const details = node instanceof HTMLDetailsElement && onPage(node);
      if (!(details instanceof HTMLDetailsElement)) continue;
      const { open } = node                      ;
      if (details.open === open) continue;
      details.open = open;
      changed.add(details);
    }
    for (const { element, top } of above.toReversed()) {
      const drawn = onPage(element);
      const box = drawn?.getBoundingClientRect();
      if (!drawn || !box?.height) continue;
      moveScrollerBy(pageScroller, box.top - top);
      keepPlace(drawn);
      break;
    }
    const focused = activeElement && copied.includes(activeElement);
    const link = focused ? onPage(activeElement) : null;
    if (link) focusDestination(link, "return");
    if (!words) return;
    const from = endOnPage(anchorNode , anchorOffset , onPage);
    const to = endOnPage(focusNode , focusOffset , onPage);
    if (!from || !to) return;
    selectEnds(from, to);
    if (String(getSelection()) !== words) clearSelection(getSelection());
  };
}
