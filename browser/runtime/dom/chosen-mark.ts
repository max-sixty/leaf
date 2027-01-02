/* The mark on the chosen one of a set, traveling from the choice the user leaves to the
 * one they press, so they see one mark move rather than one go out and another come on.
 *
 * A set opts in with `data-lf-one-mark`, whose value selects the mark in it: the chosen
 * choice, or the part of it that wears the ground or border. The set keeps its look and
 * its state as they are, and the press's result draws at once: only the mark's ground
 * and border travel, under every choice's words, and from the next frame.
 *
 * A page's own radios drawn as one segmented control (`--lf-radio-group`,
 * styles/components/controls.css) are such a set without the attribute.
 *
 * Only a click moves the mark, which includes the one Enter gives a button: one in the
 * set, or, for segmented radios, one on a button that commands a box they stand in, such
 * as a playground's preset. Their form's reset moves it too. A choice that changes by any
 * other way, such as a key that steps through the set in runs, a page that closes or a
 * revision, shows its mark in place, since the user did not aim at the set.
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

// The chosen option of a segmented fieldset.
const CHOSEN = ':scope > label:has(> input[type="radio"]:checked)';

const markIn = (set: Element) => set.querySelector(set.getAttribute(SET) ?? CHOSEN);

const isSet = (node: EventTarget): node is Element =>
  node instanceof Element &&
  (node.hasAttribute(SET) ||
    (node.matches('fieldset:has(> label > input[type="radio"])') &&
      getComputedStyle(node).getPropertyValue("--lf-radio-group") === "1"));

// The sets a click or a form's reset may move the mark of.
function setsOf(event: Event) {
  const path = event.composedPath();
  const own = path.find(isSet);
  if (own) return [own];
  const box =
    event.type === "reset"
      ? (event.target as HTMLFormElement)
      : path.find((node) => node instanceof HTMLButtonElement)?.commandForElement;
  return box ? [...box.querySelectorAll("fieldset")].filter(isSet) : [];
}

// The box that draws a mark on its way. An author's option may wear a badge in its own
// `::before`, so its fieldset draws it.
const drawerOf = (set: Element, mark: Element) =>
  set.hasAttribute(SET)
    ? { box: mark, pseudoElement: "::before" }
    : { box: set, pseudoElement: "::after" };

// A box's left and bottom padding edges, which the drawn mark's insets are from. Its top
// one is unknown for a fieldset, whose legend stands above it.
function paddingEdges(el: Element) {
  const { bottom, left } = el.getBoundingClientRect();
  const look = getComputedStyle(el);
  return {
    bottom: bottom - parseFloat(look.borderBottomWidth),
    left: left + parseFloat(look.borderLeftWidth),
  };
}

// Where the mark is drawn now, which for one still traveling is not yet on its choice.
function drawnAt(set: Element, mark: Element) {
  if (!mark.hasAttribute(TRAVELS)) return mark.getBoundingClientRect();
  const { box, pseudoElement } = drawerOf(set, mark);
  const drawn = getComputedStyle(box, pseudoElement);
  const { left, bottom } = paddingEdges(box);
  const height = parseFloat(drawn.height);
  return new DOMRect(
    left + parseFloat(drawn.left),
    bottom - parseFloat(drawn.bottom) - height,
    parseFloat(drawn.width),
    height,
  );
}

// Draws `to`, the mark now in `set`, on its way there from `from`.
function travel(set: Element, from: DOMRect, to: Element) {
  const ms = motionTime("--lf-motion-fold", to);
  if (!motionPlays() || !(ms > 0)) return;
  const { box, pseudoElement } = drawerOf(set, to);
  const { left, bottom } = paddingEdges(box);
  const { backgroundColor, borderColor, borderRadius, borderStyle, borderWidth } =
    getComputedStyle(to);
  const at = (drawn: DOMRect) => ({
    left: `${drawn.left - left}px`,
    bottom: `${bottom - drawn.bottom}px`,
    width: `${drawn.width}px`,
    height: `${drawn.height}px`,
    backgroundColor,
    borderColor,
    borderRadius,
    borderStyle,
    borderWidth,
  });
  const keyframes = [at(from), at(to.getBoundingClientRect())];
  // First, since Chrome draws no animation begun on a box that isn't there yet.
  // Its value tells the sheet which box that is.
  to.setAttribute(TRAVELS, pseudoElement);
  const moving = motion(box, keyframes, ms, { pseudoElement })!;
  // A choice that loses the mark before it arrives gives it up in the same frame.
  const keep = () => {
    if (markIn(set) !== to) moving.cancel();
  };
  const lost = new MutationObserver(keep);
  const arrived = () => {
    lost.disconnect();
    set.removeEventListener("input", keep);
    to.removeAttribute(TRAVELS);
  };
  lost.observe(set, { attributes: true, childList: true, subtree: true });
  // A radio's checked state is no attribute.
  set.addEventListener("input", keep);
  moving.finished.then(arrived, arrived);
}

/** Hears the clicks and resets that move a set's mark for as long as the root stands. */
export const chosenMarkLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    const pressed = (event: Event) => {
      for (const set of setsOf(event)) {
        const left = markIn(set);
        if (!left) continue;
        // Read before the press is answered, which takes a mark in flight off its choice.
        const from = drawnAt(set, left);
        if (!(from.width > 0)) continue;
        nextRender(() => {
          const reached = markIn(set);
          if (reached && reached !== left) travel(set, from, reached);
        });
      }
    };
    for (const type of ["click", "reset"])
      document.addEventListener(type, pressed, { capture: true, signal });
  }),
);
