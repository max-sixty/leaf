/* Compiled from navigation_question_walk.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/navigation/question-walk.spec.ts does inside the page. */
import {             stand } from "../../dev/leaf_dev/in_page/contributions.js";
import { heldQuestion, placeOf, readAtom } from "/runtime/check-api.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { scrollGesture } from "./scrolling.js";
import { fail, underWay } from "./widget_preparation.js";

/** Scroll `box` by `by` over `frames` frames (`scrollGesture`), sampling nothing. */
export function scrollBox(box         , by        , frames        ) {
  return scrollGesture(box, by, frames);
}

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
        digit?.getAttribute("data-lf-key-face") === "2",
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
let begun = false;

/** Hide `suggestion` until the browser's find reaches it, and hold the reveal that
 *  then shows it: the reveal waits for the suggestion's update, which its `lf-new`
 *  says is the suggestion's preparation, one piece of work (`underWay`) until
 *  `failReveal`. */
export function holdRevealOf(suggestion             )       {
  suggestion.hidden = "until-found";
  suggestion.addEventListener(
    "beforematch",
    () => {
      begun = true;
      const said = suggestion.querySelector("lf-new");
      if (!said) throw new Error("the suggestion holds no lf-new");
      const update = underWay(REVEAL);
      said.dispatchEvent(new PendingTaskEvent(update));
      Object.defineProperty(suggestion, UPDATE, { value: update, configurable: true });
      queueMicrotask(() => Reflect.deleteProperty(suggestion, UPDATE));
    },
    { once: true },
  );
}

/** Whether the reveal `holdRevealOf` holds has begun. */
export function revealBegun()          {
  return begun;
}

/** Fail the reveal `holdRevealOf` holds with `message`. */
export function failReveal(message        )       {
  fail(REVEAL, message);
}

/** Stand a contribution on `shot`, a widget drawn in a reply the panel shows, as the
 *  widget's own contribution stands on each drawing of it. */
export function captureReply(shot         )       {
  const entry        = { key: "review", glyph: "R", label: "Review reply capture" };
  stand("reply-capture", shot, { entries: [entry] });
}
