/* Leaf's own landing: the scroll that brings a target clear of the chrome
   (readings/landing-scroll.ts), the band it lands targets in, and the moment a trip's
   landing starts. */
import { landingBand } from "/runtime/check-api.js";
import { scrollIntoView } from "/runtime/leaf.js";

/** Bring `target` clear of the panel as a Tab's arrival does, moving nothing where the
 *  user already sees it. */
export function landOn(target: Element): void {
  scrollIntoView(target, { block: "nearest" });
}

/** The band the page lands a target in (dom/geometry.ts, `landingBand`), by its top
 *  and bottom in the window: clear of whatever chrome covers the window's edges, which
 *  with the floating panel at the foot leaves the window's own top. */
export function band(): { top: number; bottom: number } {
  const shown = landingBand(document.scrollingElement ?? document.documentElement);
  if (!shown) throw new Error("the page has no landing band");
  return { top: shown.top, bottom: shown.bottom };
}

/** The room a landing keeps above `target`: its scroll margin, or what Leaf gives every
 *  box where that is more (`--lf-landing-clear`, element-marks.css). */
export function roomAbove(target: Element): number {
  const style = getComputedStyle(target);
  return Math.max(
    Number.parseFloat(style.scrollMarginTop),
    Number.parseFloat(style.getPropertyValue("--lf-landing-clear")),
  );
}

/** Where the page lands the top of `target` in the window: the top of its band, past the
 *  room `target` keeps above it. */
export function landingTop(target: Element): number {
  return band().top + roomAbove(target);
}

/** Run `then` once, before the next trip's first frame. A trip adds its return stop and
 *  sets off its landing in one task, and the landing moves nothing until its first
 *  frame, so `then`, or a microtask it queues, runs while the page still stands where
 *  the trip left it. A test's own module arms it with what the test does there. */
export function beforeLandingFrame(then: () => void): void {
  const pushState = history.pushState;
  history.pushState = function (...args) {
    history.pushState = pushState;
    pushState.apply(this, args);
    then();
  };
}
