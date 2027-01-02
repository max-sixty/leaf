/* Reading steps: `j` and `k` by lines, `d` and `u` by most of a page, Go-to's jumps to an
   edge, and aligning the current item at the top. They move only the scroll, leaving
   focus, selection and history alone.

   A step moves the region the user is reading: the box they last acted in, else the
   region's own scroller. At its edge the step goes on up the CSS scroll chain, as the
   wheel does, out of a floating thread to the page, or out of a live sample to the page
   holding it. A page is the part of the box the user can see, less what the panel's row
   covers (`landingBand`).

   A page that can't take a step with no region named hands it to the region showing the
   most that can, as in a workspace whose page stands still, so the keys never run out on
   a fresh load. A step up does so only where the window holds all of `main`; elsewhere
   there is nothing above to read, and moving a log would stop it following its newest
   entry. The page stays ahead of a region chosen this way until the user acts there. */
import { readAtom } from "../base/state-atom.js";
import { pageSelection } from "../annotations/composing/capture.js";
import { focused } from "../dom/focus.js";
import { layoutWindow } from "../dom/geometry.js";
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { pageRange, userCaret } from "../dom/native-selection.js";
import { SCROLL_SLACK, pageScroller } from "../dom/scrolling.js";
import { scrollLimit } from "../shared/scroll-range.js";
import { isWithin } from "../lib/composed-tree.js";
import { closestAcross, renderedOrder } from "../shared/shadow-tree.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { blockAt, focusInPage, inPage, layoutBox } from "../readings/passages.js";
import { readingBlock } from "../readings/reading-place.js";
import {
  chooseReadingRegion,
  chosenReadingRegion,
  effectiveScroller,
  readingNode,
  readingRegionFor,
  regionScrollBehavior,
  shownRegionBounds,
  unconcealedReadingRegions,
  userReadingRegion,
  type ReadingRegion,
} from "../readings/reading-regions.js";
import { scrollChainOf } from "../readings/scroll-containers.js";
import {
  chainStep,
  readingStep,
  stepAlong,
  takesStep,
} from "../readings/step-chain.js";
import { heldQuestion, placeOf } from "../records/current-target.js";
import { THREAD } from "../records/thread/selectors.js";
import { heldPagePlace } from "../records/walks.js";

export function placeThreadEdge(thread: Element | null, edge: ScrollLogicalPosition) {
  scrollIntoView(thread, { block: edge });
}

const stepStart = (region: ReadingRegion) => {
  const at = readingNode();
  if (isWithin(at, region.host)) {
    const containing = scrollChainOf(at).next().value;
    if (isWithin(containing, region.host) && readingStep(containing, new Map()))
      return containing;
  }
  return effectiveScroller(region);
};
// Of regions showing as much, in whole pixels so that equal panes tie, the one with the
// most to scroll, since the shorter is soon spent, then the first in page order.
const regionForStep = (amount: number) => {
  let most: { region: ReadingRegion; area: number; range: number } | null = null;
  for (const region of unconcealedReadingRegions()) {
    const { host, body } = region;
    const bounds =
      takesStep(body, amount) &&
      regionScrollBehavior(region) === "bounded" &&
      inPage(host) &&
      nativeModalAdmits(body) &&
      shownRegionBounds(region);
    if (!bounds) continue;
    const area =
      Math.round(bounds.right - bounds.left) * Math.round(bounds.bottom - bounds.top);
    const range = scrollLimit(body);
    const ahead = most
      ? area - most.area || range - most.range || renderedOrder(most.region.host, host)
      : 1;
    if (ahead > 0) most = { region, area, range };
  }
  return most?.region;
};
const mainFits = () => {
  const { top, bottom } = (layoutBox() ?? pageScroller).getBoundingClientRect();
  const view = layoutWindow();
  return top >= view.top - SCROLL_SLACK && bottom <= view.bottom + SCROLL_SLACK;
};
// Where a step starts, and the region it chooses on the way, if any.
const stepOrigin = (amount: number) => {
  const named = userReadingRegion();
  const chosen = chosenReadingRegion();
  if (named && named.id !== chosen?.id) return { from: stepStart(named), choose: null };
  const at = readingNode();
  const from = focusInPage(at) ? scrollChainOf(at).next().value : pageScroller;
  if (from !== pageScroller || takesStep(from, amount)) return { from, choose: null };
  const choosing = !chosen && (amount > 0 || mainFits());
  const region = chosen ?? (choosing ? regionForStep(amount) : undefined);
  return {
    from: region ? region.body : pageScroller,
    choose: region && !chosen ? region : null,
  };
};
export const stepReading = (amount: number, unit: "page" | "pixel") => {
  const { from, choose } = stepOrigin(amount);
  if (choose) chooseReadingRegion(choose);
  stepAlong(from, amount, unit);
};
/** The step a press of `amount` would take now, or null where it would move nothing. */
export const readingStepAt = (amount: number) =>
  chainStep(stepOrigin(amount).from, amount) || null;
const currentItem = () => {
  // From the panel, the item is where they stepped in from.
  const at = heldPagePlace(readAtom) ?? focused(readAtom);
  const item = heldQuestion(readAtom, at);
  if (item && isWithin(at, item)) return item;
  const thread = closestAcross(at, THREAD);
  if (thread) return thread;
  const region = readingRegionFor(at) ?? userReadingRegion();
  const inReading = (node: Node | null | undefined) =>
    !region || isWithin(node ?? null, region.body);
  const place = placeOf(readAtom, at);
  const focusedItem = blockAt(place) ?? place;
  if (
    focusedItem &&
    inReading(focusedItem) &&
    place !== region?.host &&
    place !== region?.body
  )
    return focusedItem;
  const selection = pageSelection();
  const start = selection && pageRange(selection).startContainer;
  if (start && inReading(start)) return blockAt(start);
  const caret = userCaret()?.element;
  return (
    (inReading(caret) && blockAt(placeOf(readAtom, caret))) || readingBlock(region)
  );
};
export const alignTop = () => {
  const item = currentItem();
  if (item) scrollIntoView(item, { block: "start", sideways: false });
};
