/* Compiled from navigation_question_walk.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/navigation/test_question_walk.py does inside the page. */
import { scrollGesture } from "./scrolling.js";

/** Scroll `box` as `scrollGesture` does, reading on each frame whether `#right` stands
 *  in the window's top half and whether it wears its digit, 2. */
export function rightChoiceWearsItsDigit(box         , by        , frames        ) {
  return scrollGesture(box, by, frames, () => {
    const choice = document.getElementById("right");
    if (!choice) throw new Error("no #right on the page");
    const digit = choice.querySelector(".lf-key-badge");
    const top = choice.getBoundingClientRect().top;
    return {
      seen: top >= 0 && top < innerHeight / 2,
      worn:
        Boolean(digit?.checkVisibility({ opacityProperty: true })) &&
        digit?.textContent.trim() === "2",
    };
  });
}
