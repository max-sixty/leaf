/* Motion the page keeps for a reader who asked for less.
 *
 * Leaf stops its own stylesheets' motion under `prefers-reduced-motion` and leaves the
 * page's to the page (state.css), so a page that ignores the preference animates
 * anyway. The render check sets the preference and asks this which animations on the
 * page's content are still running: an endless spinner or pulse, or a long animation
 * not yet done. Leaf's own interface is held out, since its motion is Leaf's to stop.
 * A transition runs only while a property changes, so a settled page shows none; one
 * the page starts on a gesture is outside this reading, and so is one a scroll timeline
 * drives, such as lf-trace's overview window, which moves only as the reader scrolls. */
import { inPage } from "/runtime/check-api.js";
import { at } from "./locate.js";

export function unreducedMotion() {
  const found = new Map();
  for (const animation of document.getAnimations()) {
    const { effect } = animation;
    const target = effect && "target" in effect ? effect.target : null;
    if (!(target instanceof Element) || animation.playState !== "running") continue;
    if (!(animation.timeline instanceof DocumentTimeline)) continue;
    if (!inPage(target) || target.closest(".lf-ui")) continue;
    found.set(target, { code: "unreduced-motion", at: at(target) });
  }
  return [...found.values()];
}
