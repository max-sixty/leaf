/* A trial's switch, to be thrown away with it: which arrangement of a phone's thread
   (thread-place.ts) the trial page's own control has written on the root. */
import { createStateAtom } from "../base/state-atom.js";

export type Arrangement = "today" | "A" | "B" | "C" | "D";
const SAYS = "data-trial-thread-place";
const said = () =>
  (document.documentElement.getAttribute(SAYS) ?? "today") as Arrangement;
const at = createStateAtom<Arrangement>(said());
new MutationObserver(() => at.set(said())).observe(document.documentElement, {
  attributes: true,
  attributeFilter: [SAYS],
});
export const arrangementAtom = at.atom;
