/* The mark on the chosen one of a set, traveling from the choice the user leaves to the
 * one they press, so they see one mark move rather than one go out and another come on.
 *
 * A set opts in with `data-lf-one-mark`, whose value selects the mark in it: the chosen
 * choice, or the part of it that wears the ground or border. The set keeps its look and
 * its state as they are, and the press's result draws at once: only the mark's ground
 * and border travel, under every choice's words, and from the next frame.
 *
 * Only a click in the set moves the mark, which includes the one Enter gives a button. A
 * choice that changes by any other way, such as a key that steps through the set in runs,
 * a page that closes or a revision, shows its mark in place, since the user did not aim
 * at the set.
 *
 * One box anchored in CSS to the chosen choice, with a transition on its insets, would
 * need almost no script, but it also travels when the set's layout shifts: when a row
 * above the chosen one grows, the box comes off its row and slides after it. Firefox moves
 * it at once, without its transition, and Safari before 26, which can't anchor it, would
 * show no mark at all, since that box is the mark at rest too.
 *
 * Experimental: change this freely, or take it out. Without it each set shows its mark in
 * place. */
import { Effect, Layer } from "/vendor/effect-ui.js";
import { nextRender } from "../shared/frame-pass.js";
import { motionTime } from "../shared/motion-timing.js";
import { motion, motionPlays } from "./motion.js";

const SET = "data-lf-one-mark";
const TRAVELS = "data-lf-mark-travels";

const markIn = (set: Element) => set.querySelector(set.getAttribute(SET)!);

// A box's padding box, which the insets of a box drawn in it are from.
function paddingBox(el: Element) {
  const { top, right, bottom, left } = el.getBoundingClientRect();
  const look = getComputedStyle(el);
  return {
    top: top + parseFloat(look.borderTopWidth),
    right: right - parseFloat(look.borderRightWidth),
    bottom: bottom - parseFloat(look.borderBottomWidth),
    left: left + parseFloat(look.borderLeftWidth),
  };
}

// Where the mark is drawn now, which for one still traveling is not yet on its choice.
function drawnAt(mark: Element) {
  if (!mark.hasAttribute(TRAVELS)) return mark.getBoundingClientRect();
  const drawn = getComputedStyle(mark, "::before");
  const { left, top } = paddingBox(mark);
  return new DOMRect(
    left + parseFloat(drawn.left),
    top + parseFloat(drawn.top),
    parseFloat(drawn.width),
    parseFloat(drawn.height),
  );
}

// Draws `to`, the mark now in `set`, on its way there from `from`.
function travel(set: Element, from: DOMRect, to: Element) {
  const ms = motionTime("--lf-motion-fold", to);
  if (!motionPlays() || !(ms > 0)) return;
  const { top, right, bottom, left } = paddingBox(to);
  const { backgroundColor, borderColor, borderStyle, borderWidth } =
    getComputedStyle(to);
  const at = (drawn: DOMRect) => ({
    inset: [
      drawn.top - top,
      right - drawn.right,
      bottom - drawn.bottom,
      drawn.left - left,
    ]
      .map((edge) => `${edge}px`)
      .join(" "),
    backgroundColor,
    borderColor,
    borderStyle,
    borderWidth,
  });
  const keyframes = [at(from), at(to.getBoundingClientRect())];
  // First, since Chrome draws no animation begun on a box that isn't there yet.
  to.setAttribute(TRAVELS, "");
  const moving = motion(to, keyframes, ms, { pseudoElement: "::before" })!;
  // A choice that loses the mark before it arrives gives it up in the same frame.
  const lost = new MutationObserver(() => {
    if (markIn(set) !== to) moving.cancel();
  });
  const arrived = () => {
    lost.disconnect();
    to.removeAttribute(TRAVELS);
  };
  lost.observe(set, { attributes: true, childList: true, subtree: true });
  moving.finished.then(arrived, arrived);
}

/** Hears the clicks that move a set's mark for as long as the root stands. */
export const chosenMarkLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    document.addEventListener(
      "click",
      (event) => {
        const set = event
          .composedPath()
          .find(
            (node): node is Element =>
              node instanceof Element && node.hasAttribute(SET),
          );
        const left = set && markIn(set);
        if (!left) return;
        // Read before the press is answered, which takes a mark in flight off its choice.
        const from = drawnAt(left);
        if (!(from.width > 0)) return;
        nextRender(() => {
          const reached = markIn(set);
          if (reached && reached !== left) travel(set, from, reached);
        });
      },
      { capture: true, signal },
    );
  }),
);
