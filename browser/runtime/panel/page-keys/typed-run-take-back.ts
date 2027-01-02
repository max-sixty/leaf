/* Putting back what the shortcuts in a run of keys did, so its words can go in a comment
   on what the user was at: gestures by Undo, modes and layers by Escape's own steps, the
   panel's two toggles by a second press, and the user's place by the focus and scroll the
   run began with. What a key copied stays copied. */
import { readAtom } from "../../base/state-atom.js";
import { setScroll, stopWhereItStands } from "../../dom/arrivals.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { type KeyAddress, sameAddress } from "../../dom/keyboard/key-reading.js";
import { askKey } from "../../dom/keyboard/key-scopes.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { pageScroller } from "../../dom/scrolling.js";
import { blurToReading } from "../../readings/focus-return.js";
import { newestGesture } from "../../records/undo.js";
import { pressCommand } from "./typed-run.js";

// The commands a second press of which takes back the first.
const TOGGLES = ["panel.floating.icon", "panel.floating.fold"];
const STEPS = 8;
const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
const closes = () => keyReading(readAtom).reading.closes;
const same = (a: KeyAddress | null, b: KeyAddress | null) =>
  a === b || (a !== null && b !== null && sameAddress(a, b));

/** Notes where the user is, and returns what puts them back there once `ran` has run. */
export const placeToReturnTo = () => {
  const focus = focused(readAtom);
  const { scrollTop: top } = pageScroller;
  const gesture = newestGesture(readAtom);
  const step = closes();
  return async (ran: readonly string[]) => {
    await frame();
    for (let left = STEPS; left && newestGesture(readAtom) !== gesture; left -= 1) {
      pressCommand("history.undo");
      await frame();
    }
    for (let left = STEPS, at; left && (at = closes()) && !same(at, step); left -= 1) {
      askKey(at);
      await frame();
    }
    for (const toggle of TOGGLES)
      if (ran.filter((command) => command === toggle).length % 2) pressCommand(toggle);
    if (focus?.isConnected && focus !== document.body)
      focusDestination(focus, "return");
    else blurToReading();
    stopWhereItStands(pageScroller);
    setScroll(pageScroller, { top });
    await frame();
  };
};
