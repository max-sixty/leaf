/* The mark on the chosen one of a set, traveling from the choice the user leaves to the
 * one they press, so they see one mark move rather than one go out and another come on.
 *
 * A set says it has one mark with `data-lf-one-mark`, whose value selects the part of a
 * choice that wears it, or is empty where the whole control does. The chosen one is the
 * one its ARIA state names, so a set keeps its look and its state as they are, and the
 * press's result draws at once: only the mark's ground and border travel, under every
 * choice's words, and from the next frame.
 *
 * Only a click in the set moves the mark, which includes the one Enter gives a button. A
 * choice that changes by any other way, such as a key that steps through the set in runs,
 * a page that closes or a revision, shows its mark in place, since the user did not aim
 * at the set. */
import { Effect, Layer } from "/vendor/effect-ui.js";
import { nextRender } from "../shared/frame-pass.js";
import { motionTime } from "../shared/motion-timing.js";
import { motion, motionPlays } from "./motion.js";

const SET = "[data-lf-one-mark]";
const CHOSEN =
  '[aria-current]:not([aria-current="false"]), [aria-selected="true"], [aria-checked="true"]';

const markIn = (set: Element) => {
  const chosen = [...set.querySelectorAll(CHOSEN)].find(
    (one) => one.closest(SET) === set,
  );
  const part = set.getAttribute("data-lf-one-mark");
  return (part && chosen?.querySelector(part)) || chosen;
};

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

/** Hears the clicks that move a set's mark for as long as the root stands. */
export const chosenMarkLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    // The marks in flight, each with the animation that carries it.
    const traveling = new Map<Element, Animation>();

    // Gives a choice its own ground back, whether its mark has arrived or moves on.
    function rest(mark: Element) {
      const moving = traveling.get(mark);
      if (!moving) return;
      traveling.delete(mark);
      moving.cancel();
      mark.removeAttribute("data-lf-mark-travels");
    }

    // Where the mark is drawn now, which for one still traveling is not yet on its choice.
    function drawnAt(mark: Element) {
      if (!traveling.has(mark)) return mark.getBoundingClientRect();
      const drawn = getComputedStyle(mark, "::before");
      const { left, top } = paddingBox(mark);
      return new DOMRect(
        left + parseFloat(drawn.left),
        top + parseFloat(drawn.top),
        parseFloat(drawn.width),
        parseFloat(drawn.height),
      );
    }

    function travel(from: DOMRect, to: Element) {
      const ms = motionTime("--lf-motion-mark", to);
      if (!motionPlays() || !(ms > 0)) return;
      // A key can have moved the choice off this one while its mark was still on its way.
      const earlier = traveling.get(to);
      const { top, right, bottom, left } = paddingBox(to);
      const { backgroundColor, borderColor, borderStyle, borderWidth } =
        getComputedStyle(to, earlier && "::before");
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
      if (!earlier) to.setAttribute("data-lf-mark-travels", "");
      const moving = motion(to, keyframes, ms, { pseudoElement: "::before" });
      if (!moving) return;
      traveling.set(to, moving);
      earlier?.cancel();
      const arrived = () => {
        if (traveling.get(to) === moving) rest(to);
      };
      moving.finished.then(arrived, arrived);
    }

    document.addEventListener(
      "click",
      (event) => {
        const set = event
          .composedPath()
          .find(
            (node): node is Element => node instanceof Element && node.matches(SET),
          );
        const left = set && markIn(set);
        if (!left) return;
        // Read before the press is answered, which takes a mark in flight off its choice.
        const from = drawnAt(left);
        if (!(from.width > 0)) return;
        nextRender(() => {
          const reached = markIn(set);
          if (!reached || reached === left) return;
          rest(left);
          travel(from, reached);
        });
      },
      { capture: true, signal },
    );
  }),
);
