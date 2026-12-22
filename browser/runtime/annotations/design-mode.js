/* Compiled from design-mode.ts by build/typescript.mjs; edit that file. */ /* Design mode: the user marking presentation or interaction intent, what a widget looks
   like or does, a control on the page.

   A mode rather than a sequence, because it is entered for a batch of remarks and changes
   what a press on the page means: a press comments on what it lands on and does nothing
   else, so a card can be pointed at without moving it and a pick mark without picking. The
   mode is about what the agent made: the page, a margin entry, which stands for a page
   item or is a widget's own action, and a widget the agent sent in a reply. Leaf's own
   chrome works as it does outside the mode: a remark on it has no reader who can act on
   it, and a mode that took it would take the way out of whatever the mode's own send
   opened. Prose keeps the browser's selection, since words are still the way to point at
   words, and a plain click on prose comments on the block it is in. Every comment opened
   while it stands carries `about: "design"`, which is how the agent tells design intent
   from a remark about the page's words (composing/box-acts.js, `openBox`).

   Whether it stands is the page's modes' to say (dom/page-modes.js), which
   `setDesignMode` enters and leaves; the mode's keys, its legend and the name under the
   pointer are views the chrome draws from that reading (design.js). */
import {                readAtom, stateOf } from "../base/state-atom.js";
import { DESIGN_MODE_KEY } from "../base/design-readings.js";
import { enterPageMode, leavePageMode, pageModeStands } from "../dom/page-modes.js";
import {
  aimTargetAt,
  aimTargets,
  designPressAt,
} from "../readings/anchor-resolution.js";
import { leafSurface } from "../readings/passages.js";
import { tabEntry } from "../state/storage.js";
import { Schema } from "/vendor/effect-ui.js";
import { overlay } from "./overlay.js";

/** Whether the user is in Design mode, read through `get` or once. */
export const designStands = (get           = readAtom) => pageModeStands(get, "design");
// Whether this tab was in Design mode, kept for the page until the tab closes, so a reload
// returns to it.
const kept = stateOf(
  tabEntry({
    key: DESIGN_MODE_KEY,
    schema: Schema.Boolean,
    defaultValue: () => false,
  }),
);
/** Another page mode entering takes Design mode off through its exit. */
export function setDesignMode(on         ) {
  if (on) enterPageMode("design", () => setDesignMode(false));
  else leavePageMode("design");
  kept.set(on);
}
/** The tab's kept mode, restored without a word as the page starts. */
export const restoreDesignMode = () => {
  if (kept.peek()) setDesignMode(true);
};

const options = {
  design: true,
  marginTargetAt: (node         ) => overlay?.margin.marginTargetAt(node) ?? null,
};
/** What Design mode comments on at `node`. */
export const designTarget = (node             ) => aimTargetAt(node, options);
/** Every target of the page as the mode the user is in names them. */
export const pageTargets = () => (designStands() ? aimTargets(options) : aimTargets());
/** Which presses the mode takes at the press, ahead of the page: everything on the page
 *  but prose, and whatever in the chrome the agent made. A widget, a control, a picture:
 *  none has words to select and each has something a press would otherwise do, and the
 *  mode's promise is that it does none of it. Whether the press has a durable target
 *  decides only whether a comment box can open; it never gives the activation back to the
 *  page. Prose is left to the browser, so a drag still selects, and the click that ends a
 *  plain press on it is the page's (comment-marks.js). */
export function takesDesignPress(target             ) {
  const at = target instanceof Element ? target : target?.parentElement;
  if (!designStands() || !at) return false;
  return Boolean(leafSurface(at) ? designTarget(at) : designPressAt(at));
}
