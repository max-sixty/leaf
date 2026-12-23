/* The margin the annotation overlay draws (annotation-overlay/margin-projection.js), as
   the annotations' other owners act through it. The overlay loads apart from the
   runtime, so nothing imports it (`.config/dependency-cruiser.mjs`,
   `core-independent-of-overlay`). Instead the overlay's own Layer supplies its margin
   here for as long as it stands (`supplyMargin`): a replaceable capability registered
   for its supplier's lifetime, which its supplier alone writes. Null means the overlay
   isn't built, as on a page that draws its own annotations: no margin target, no card,
   and nothing drawn in a margin. */
import { createStateAtom, type StateReading } from "../base/state-atom.js";
import type { BoxPlacement } from "./composing/box.js";

/** What the annotations ask of the margin: the target a control in it stands for and
 *  whether a target's row holds a node, the choices it shows for a target, the thread a
 *  control opens, to put its card away, place it again, or hand back the control
 *  reactions covered; and the floating comment box's placement beside its target. */
export type Margin = Readonly<{
  closeCard: () => void;
  marginEntryChoices: (target: Element | null) => HTMLElement[];
  marginEntryContextContains: (target: Element | null, node: Element | null) => boolean;
  marginTargetAt: (node: Element | null) => Element | null;
  marginThread: (node: Element | null) => string | null;
  reactionsShown: () => boolean;
  returnToCovered: (target: Element, control: Element) => void;
  scheduleMarginCardPosition: () => void;
  placeComment: (box: HTMLElement) => FloatingPlacement;
}>;
/** The floating box's placement as the box's view holds it (box-view.js,
 *  `FloatingPlace`): what the box's acts ask of it, and its view's own starting afresh,
 *  letting go of where the box stood, and letting go of the box. */
export type FloatingPlacement = BoxPlacement &
  Readonly<{ restart: () => void; clear: () => void; letGo: () => void }>;
const supplied = createStateAtom<Margin | null>(null);
/** The margin the overlay supplies, or null while none stands. */
export const margin: StateReading<Margin | null> = supplied;
/** The overlay supplies `from` until what this gives back runs. */
export const supplyMargin = (from: Margin) => {
  supplied.set(from);
  return () => {
    if (supplied.peek() === from) supplied.set(null);
  };
};
