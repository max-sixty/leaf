/* Compiled from navigation_commenting.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/navigation/commenting.spec.ts does inside the page: the scrolls
   it reads the anchored comment box through. */
import { scrollGesture } from "./scrolling.js";

const top = (selector        ) => {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`no ${selector} on the page`);
  return element.getBoundingClientRect();
};

/** Scroll `box` as `scrollGesture` does, reading on each frame where the anchored
 *  comment box's top and `#route`'s top stand. */
export function boxAboveRoute(box         , by        , frames        ) {
  return scrollGesture(box, by, frames, () => ({
    box: top(".lf-anchored-comment-box").top,
    target: top("#route").top,
  }));
}

/** Scroll `box` as `scrollGesture` does, reading on each frame whether the anchored
 *  comment box shows, where its top stands, and where `#route`'s foot stands. */
export function boxBesideRouteFoot(box         , by        , frames        ) {
  return scrollGesture(box, by, frames, () => {
    const bar = document.querySelector(".lf-anchored-comment-box");
    if (!bar) throw new Error("no anchored comment box on the page");
    return {
      shown: bar.checkVisibility({ visibilityProperty: true }),
      box: bar.getBoundingClientRect().top,
      foot: top("#route").bottom,
    };
  });
}
