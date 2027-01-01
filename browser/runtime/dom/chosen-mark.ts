/* The mark on the chosen one of a set, traveling from the choice the user leaves to the
 * one they press, so they see one mark move rather than one go out and another come on.
 *
 * A set says it has one mark with `data-lf-one-mark`, whose value selects the part of a
 * choice that wears it, or is empty where the whole control does. The chosen one is the
 * one its ARIA state names, so a set keeps its look and its state as they are, and the
 * press's result draws at once: only the mark's ground and border travel, under every
 * choice's words, and from the next frame.
 *
 * Only a click in the set moves the mark, Enter's included. A choice that changes by any
 * other way, such as a key that steps through the set in runs, a page that closes or a
 * revision, shows its mark in place, since the user did not aim at the set. */
import { Effect, Layer } from "/vendor/effect-ui.js";
import { motionTime } from "../shared/motion-timing.js";
import { motion } from "./motion.js";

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

const traveling = new Map<Element, Animation>();

// Where the mark is drawn now, which for one still traveling is not yet on its choice.
function drawnAt(mark: Element) {
  const box = mark.getBoundingClientRect();
  if (!traveling.has(mark)) return box;
  const drawn = getComputedStyle(mark, "::before");
  const border = getComputedStyle(mark);
  return new DOMRect(
    box.left + parseFloat(border.borderLeftWidth) + parseFloat(drawn.left),
    box.top + parseFloat(border.borderTopWidth) + parseFloat(drawn.top),
    parseFloat(drawn.width),
    parseFloat(drawn.height),
  );
}

function travel(from: DOMRect, to: Element) {
  const box = to.getBoundingClientRect();
  const look = getComputedStyle(to);
  const edge = {
    top: parseFloat(look.borderTopWidth),
    right: parseFloat(look.borderRightWidth),
    bottom: parseFloat(look.borderBottomWidth),
    left: parseFloat(look.borderLeftWidth),
  };
  // Insets are from the padding box, and the mark covers the border too.
  const at = ({ top, right, bottom, left }: DOMRect) =>
    [
      top - box.top - edge.top,
      box.right - right - edge.right,
      box.bottom - bottom - edge.bottom,
      left - box.left - edge.left,
    ]
      .map((inset) => `${inset}px`)
      .join(" ");
  const worn = {
    backgroundColor: look.backgroundColor,
    borderColor: look.borderColor,
    borderStyle: look.borderStyle,
    borderWidth: look.borderWidth,
  };
  const bare = { backgroundColor: "transparent", borderColor: "transparent" };
  const ms = motionTime("--lf-motion-mark", to);
  to.setAttribute("data-lf-mark-travels", "");
  const moving = motion(
    to,
    [
      { inset: at(from), ...worn },
      { inset: at(box), ...worn },
    ],
    ms,
    { pseudoElement: "::before" },
  );
  const ground = motion(to, [bare, bare], ms);
  const rest = () => {
    if (traveling.get(to) !== moving) return;
    traveling.delete(to);
    ground?.cancel();
    to.removeAttribute("data-lf-mark-travels");
  };
  if (!moving) return to.removeAttribute("data-lf-mark-travels");
  traveling.set(to, moving);
  moving.finished.then(rest, rest);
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
          .find((node): node is Element => node instanceof Element && node.matches(SET));
        const left = set && markIn(set);
        if (!left) return;
        requestAnimationFrame(() => {
          const reached = markIn(set);
          if (!reached || reached === left || !left.isConnected) return;
          const from = drawnAt(left);
          traveling.get(left)?.cancel();
          if (from.width > 0) travel(from, reached);
        });
      },
      { capture: true, signal },
    );
  }),
);
