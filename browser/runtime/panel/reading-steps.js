/* Compiled from reading-steps.ts by build/typescript.mjs; edit that file. */ /* Reading steps: `j` and `k` by lines, `d` and `u` by most of a page, Go-to's jumps to an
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
import { Effect, Layer } from "/vendor/effect-ui.js";
import { sendToHost } from "../base/sample-port.js";
import { readAtom } from "../base/state-atom.js";
import { pageSelection } from "../annotations/composing/capture.js";
import { finishGlides } from "../dom/arrivals.js";
import { focused } from "../dom/focus.js";
import {
  landingBand,
  layoutWindow,
  shownRect,

} from "../dom/geometry.js";
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { pageRange, userCaret } from "../dom/native-selection.js";
import {
  SCROLL_SLACK,
  afterBrowserScroll,
  atScrollEnd,
  pageScroller,
  stepTo,
} from "../dom/scrolling.js";
import { intersect } from "../lib/rect.js";
import { scrollLimit } from "../lib/scroll-range.js";
import { closestAcross, renderedOrder, under } from "../lib/shadow-tree.js";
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

} from "../readings/reading-regions.js";
import { scrollChainOf } from "../readings/scroll-containers.js";
import { heldQuestion, placeOf } from "../records/current-target.js";
import { THREAD } from "../records/thread/selectors.js";
import { heldPagePlace } from "../records/walks.js";

export function placeThreadEdge(thread                , edge                       ) {
  scrollIntoView(thread, { block: edge });
}

const readingStep = (box         , clips           ) => {
  const shown = shownRect(box, clips);
  const band = shown && landingBand(box);
  if (!shown || !band) return null;
  const { top, bottom } = intersect(shown, band, { y: true });
  return bottom > top ? { box, shown, height: bottom - top } : null;
};
const stepStart = (region               ) => {
  const at = readingNode();
  if (under(at, region.host)) {
    const containing = scrollChainOf(at).next().value;
    if (under(containing, region.host) && readingStep(containing, new Map()))
      return containing;
  }
  return effectiveScroller(region);
};
const takesStep = (box         , amount        ) =>
  amount > 0 ? !atScrollEnd(box) : box.scrollTop > 0;
// Of regions showing as much, in whole pixels so that equal panes tie, the one with the
// most to scroll, since the shorter is soon spent, then the first in page order.
const regionForStep = (amount        ) => {
  let most                                                                = null;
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
const stepOrigin = (amount        ) => {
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
export const stepReading = (amount        , unit                  ) => {
  const { from, choose } = stepOrigin(amount);
  if (choose) chooseReadingRegion(choose);
  stepAlong(from, amount, unit);
};
/** The step a press of `amount` would take now, or null where it would move nothing. */
export const readingStepAt = (amount        ) =>
  chainStep(stepOrigin(amount).from, amount) || null;
// The first box of the chain from `from` that shows and can take the step. False where
// one keeps its overscroll, stands outside an open modal, or `waits`; null where the
// chain is spent.
function chainStep(
  from         ,
  amount        ,
  waits                            = () => false,
) {
  const clips = new Map();
  for (const box of scrollChainOf(from)) {
    if (!nativeModalAdmits(box) || waits(box)) return false;
    const step = readingStep(box, clips);
    if (step && takesStep(box, amount)) return step;
    if (getComputedStyle(box).overscrollBehaviorY !== "auto") return false;
  }
  return null;
}
// A step pressed during a glide goes on from where that lands, and one pressed during
// the browser's own scroll waits for it, so fast keys add up as slow ones do.
function stepAlong(from         , amount        , unit                  ) {
  finishGlides();
  const step = chainStep(from, amount, (box) =>
    afterBrowserScroll(box, () => stepAlong(from, amount, unit)),
  );
  if (step)
    stepTo(
      step.box,
      step.box.scrollTop + (unit === "page" ? amount * step.height : amount),
      { glides: Number.isFinite(amount) },
    );
  else if (step === null) sendToHost({ type: "step", detail: { amount, unit } });
}

/** A live sample's spent step, which its frame hands on (host/sample.ts) while the user
 *  is still in that frame. */
export const sampleStepsLayer = Layer.effectDiscard(
  Effect.map(Effect.abortSignal, (signal) =>
    document.addEventListener(
      "lf-sample-step",
      (event) => {
        const frame = event.composedPath()[0];
        if (frame instanceof Element && focused(readAtom) === frame)
          stepAlong(frame, event.detail.amount, event.detail.unit);
      },
      { signal },
    ),
  ),
);

const currentItem = () => {
  // From the panel, the item is where they stepped in from.
  const at = heldPagePlace(readAtom) ?? focused(readAtom);
  const item = heldQuestion(readAtom, at);
  if (item && under(at, item)) return item;
  const thread = closestAcross(at, THREAD);
  if (thread) return thread;
  const region = readingRegionFor(at) ?? userReadingRegion();
  const inReading = (node                         ) =>
    !region || under(node ?? null, region.body);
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
