/* The reactions `e` raises in the margin, as state the margin, the marks and the page's
   keys read. What raises and ends them, and the way back they owe the user, is
   reactions.js's. */
import { Atom } from "/vendor/effect-ui.js";
import { createStateAtom, type StateReading } from "../base/state-atom.js";
import { followFiling } from "../readings/passages.js";
import type { Anchor } from "../../types/domain.js";
import { box } from "./composing/box.js";

/** The reactions raised, from the press until their view ends them: the anchor they react
 *  on, the element it stands on, where the user stood as `e` raised them, and, once a
 *  close has marked them closing, whether their view hands the user back, or the margin
 *  does, to the control the reactions covered. */
export type Raised = {
  readonly key: number;
  readonly anchor: Anchor;
  readonly target: Element;
  readonly from: Element | null;
  readonly closing: null | { readonly back: boolean; readonly covered: boolean };
};
const raised = createStateAtom<Raised | null>(null);
export const marginReactions: StateReading<Raised | null> = raised;

let raises = 0;
export const raiseReactions = (on: Pick<Raised, "anchor" | "target" | "from">) =>
  raised.set({ key: ++raises, ...on, closing: null });
/** Marks the ones raised closing, by who hands the user back. */
export const closeReactions = (closing: NonNullable<Raised["closing"]>) => {
  const now = raised.peek();
  if (now) raised.set({ ...now, closing });
};
export const endReactions = () => raised.set(null);

/** The contribution the reactions stand in the margin by, which the margin shows in
 *  place of the cluster's choices while they stand (`standingReactions`). */
export const MARGIN_REACTIONS = "responses";
/** The reactions standing in the margin, read through `get`: the ones `e` raised until a
 *  close marks them closing, the box opens, or their target leaves the page. Their
 *  contribution, their keys and the margin's choices follow this; none of them reads the
 *  margin to know it. */
export const standingReactions = Atom.make((get) => {
  const now = get(raised.atom);
  if (!now || now.closing || get(box.atom).on) return null;
  followFiling(get);
  return now.target.isConnected ? now : null;
});
