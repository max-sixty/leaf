/* Compiled from navigation_question_walk.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/navigation/test_question_walk.py does inside the page. */
import {             stand } from "../../dev/leaf_dev/in_page/contributions.js";
import { heldQuestion, placeOf, readAtom } from "/runtime/check-api.js";
import { scrollGesture } from "./scrolling.js";
import { fail, prepare } from "./widget_preparation.js";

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

/** The id of the question the user holds where they stand now, or null. */
export function questionHeld()                {
  return heldQuestion(readAtom)?.id ?? null;
}

/** The id of the place `node` stands for, or null where it stands for none. */
export function placeFor(node         )                {
  return placeOf(readAtom, node)?.id ?? null;
}

const REVEAL = "question reveal";
// The promise a reveal waits on for each element it opens (dom/widget-elements.ts,
// `reveal`).
const UPDATE = "updateComplete"                        ;
let revealing                                  = null;

/** Hide `suggestion` until the browser's find reaches it, and hold the reveal that
 *  then shows it: the reveal waits for the suggestion's update, and its `lf-new` says
 *  that work is the suggestion's preparation (`prepare`), until `failReveal`. */
export function holdRevealOf(suggestion             )       {
  suggestion.hidden = "until-found";
  suggestion.addEventListener(
    "beforematch",
    () => {
      const { promise, reject } = Promise.withResolvers      ();
      revealing = reject;
      const said = suggestion.querySelector("lf-new");
      if (!said) throw new Error("the suggestion holds no lf-new");
      prepare(said, REVEAL);
      Object.defineProperty(suggestion, UPDATE, { value: promise, configurable: true });
      queueMicrotask(() => Reflect.deleteProperty(suggestion, UPDATE));
    },
    { once: true },
  );
}

/** Whether the reveal `holdRevealOf` holds has begun. */
export function revealBegun()          {
  return revealing !== null;
}

/** Fail the reveal `holdRevealOf` holds with `message`. */
export function failReveal(message        )       {
  if (!revealing) throw new Error("no reveal is held");
  revealing(new Error(message));
  fail(REVEAL, message);
}

/** Stand a contribution on `shot`, a widget drawn in a reply the panel shows, as the
 *  widget's own contribution stands on each drawing of it. */
export function captureReply(shot         )       {
  const entry        = { key: "review", glyph: "R", label: "Review reply capture" };
  stand("reply-capture", shot, { entries: [entry] });
}
