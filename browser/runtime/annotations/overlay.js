/* Compiled from overlay.ts by build/typescript.mjs; edit that file. */ /* The margin the annotation overlay draws (annotation-overlay/margin-projection.js), as
   the annotations' other owners act through it. The overlay loads apart from the
   runtime, so nothing imports it (`.config/dependency-cruiser.mjs`,
   `core-independent-of-overlay`). Instead the overlay's own Layer supplies its margin
   here for as long as it stands (`supplyMargin`): a replaceable capability registered
   for its supplier's lifetime, which its supplier alone writes. Null means the overlay
   isn't built, as on a page that draws its own annotations: no margin target, no card,
   and nothing drawn in a margin. */
import { createStateAtom,                   } from "../base/state-atom.js";


/** What the annotations ask of the margin: the target a control in it stands for and
 *  whether a target's row holds a node, the choices it shows for a target, the thread a
 *  control opens, to put its card away, place it again, or hand back the control
 *  reactions covered; and the floating comment box's placement beside its target. */











/** The floating box's placement as the box's view holds it (box-view.js,
 *  `FloatingPlace`): what the box's acts ask of it, and its view's own starting afresh,
 *  letting go of where the box stood, and letting go of the box. */


const supplied = createStateAtom               (null);
/** The margin the overlay supplies, or null while none stands. */
export const margin                              = supplied;
/** The overlay supplies `from` until what this gives back runs. */
export const supplyMargin = (from        ) => {
  supplied.set(from);
  return () => {
    if (supplied.peek() === from) supplied.set(null);
  };
};
