/* Compiled from focus-box.ts by build/typescript.mjs; edit that file. */ /* The face a control is shown by, for the readers of geometry: the box that stands for
   the control on screen and wears its focus ring.

   A control whose face is a box around it, as a choice's words and radio are one face,
   names that box with a selector in `--lf-focus-box` (base.css). The browser draws the
   ring: the control's own positioned pseudo-element covers the box while the control
   shows focus (`:focus-visible`, or `:focus` for a closed text field), so no script
   marks focus anywhere. The declaration is what the geometry readers ask of a control
   that may not be focused: pins keep off a tile's whole face (pin-seating.js), Go-to
   hints a transparent select by the icon it lies over (go-to-sequence.js), a card
   stands past a decision's ring (mark-room.js), and a landing shows the whole ring
   (landing-scroll.js). */
import { isElement, renderedParent } from "../lib/shadow-tree.js";

// The box that shows `node`'s focus: the nearest around it that matches the selector
// `node` names in `--lf-focus-box`, short of the document roots, or none. A name that
// isn't a selector, such as a quoted one, is reported and names no box.
export function focusBox(node         ) {
  const selector = getComputedStyle(node).getPropertyValue("--lf-focus-box").trim();
  if (!selector) return null;
  try {
    for (
      let box = renderedParent(node);
      isElement(box) && box !== document.body && box !== document.documentElement;
      box = renderedParent(box)
    )
      if (box.matches(selector)) return box;
  } catch (error) {
    reportError(error);
  }
  return null;
}

// The box a focus ring on `node` stands on: its face while it holds focus, as a choice
// rings its radio and words together, and otherwise `node` itself.
export function ringBox                           (node   )              {
  if (!isElement(node) || !node.matches(":focus")) return node;
  return focusBox(node) ?? node;
}
