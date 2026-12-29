/* Compiled from focus-box.ts by build/typescript.mjs; edit that file. */ /* The face a control is shown by, for the readers of geometry: the box that stands for
   the control on screen and wears its focus ring.

   A delegated control wears `data-lf-focus-face="control"` inside a face wearing
   `data-lf-focus-face=""` or `data-lf-focus-face="over"`, a direct `[data-lf-scroll]` child
   inside `[data-lf-reading-role="pane"]` delegates to that pane, and a choice radio or
   checkbox delegates to its enclosing `<label>` (controls.css, page-controls.css). Core
   paints the ring in CSS (element-marks.css, surfaces.css), and geometry reads the same
   relationship straight from the DOM without a `getComputedStyle` pass: pins keep off a
   tile's whole face (pin-seating.js), Go-to hints a transparent select by the icon it
   lies over (go-to-targets.ts), a card stands past a decision's ring (mark-room.js),
   and a landing shows the whole ring (landing-scroll.js). */
import {
  closestAcross,
  isElement,
  isHTML,
  renderedParent,
} from "../lib/shadow-tree.js";
import { DIRECT_PRESSES, PRESSES } from "./control-selectors.js";

const FACE = '[data-lf-focus-face=""], [data-lf-focus-face="over"]';
// Mirrors `PAGE_CONTROL` in `build/styles.mjs` (`Face: Choice`), held equal by
// `build/registry.test.mjs`. Evaluated one selector at a time so happy-dom and real
// browsers agree on `.lf-chrome *`.
const PAGE_CONTROL_EXCLUDED = ["[data-lf-offer]", ".lf-chrome *"]         ;

/** A box that is the face of a direct press inside it, as an option is of its mark: a press
 *  anywhere on the box is a press on that control. */
const FACED = `[data-lf-focus-face="control"]:is(${DIRECT_PRESSES})`;
export const PRESS_FACE = `[data-lf-focus-face=""]:has(${FACED})`;

/** The box a press at `node` lands on, and the control the press works: the box itself,
 *  the one a label names, or the one a face stands for. Null where it lands on neither. */
export function pressAt(node         ) {
  const box = closestAcross(node, `${PRESSES}, ${PRESS_FACE}`);
  if (!box) return null;
  if (isHTML(box, "label")) return { box, control: box.control };
  return { box, control: box.matches(PRESS_FACE) ? box.querySelector(FACED) : box };
}

// The box that shows `node`'s focus, or null when `node` carries its own ring.
export function focusBox(node         ) {
  if (node.getAttribute("data-lf-focus-face") === "control") {
    const parent = renderedParent(node);
    const face = isElement(parent) ? closestAcross(parent, FACE) : null;
    if (face && face !== document.body && face !== document.documentElement)
      return face;
    return null;
  }
  if (node.hasAttribute("data-lf-scroll")) {
    const parent = renderedParent(node);
    if (isElement(parent) && parent.getAttribute("data-lf-reading-role") === "pane")
      return parent;
  }
  if (node.matches('input[type="radio"], input[type="checkbox"]')) {
    const label = node.closest("label");
    if (
      label &&
      (label.classList.contains("lf-choice") ||
        (!node.hasAttribute("data-lf-offer") &&
          !PAGE_CONTROL_EXCLUDED.some((selector) => label.matches(selector))))
    )
      return label;
  }
  return null;
}

// The box a focus ring on `node` stands on: its face while it holds focus, as a choice
// rings its radio and words together, and otherwise `node` itself.
export function ringBox                           (node   )              {
  if (!isElement(node) || !node.matches(":focus")) return node;
  return focusBox(node) ?? node;
}
