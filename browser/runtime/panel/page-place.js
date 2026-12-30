/* Compiled from page-place.ts by build/typescript.mjs; edit that file. */ /* Where the user stood on the page before stepping into the floating panel
   (records/walks.ts, `pagePlace`), and the commands that worked there. It is still where
   they are on the page while they stand in the panel, and a row's command that acts on
   that place gets it back.

   The commands are the keyboard's own last reading from outside the panel. Many owners
   report a command only while the user is where it works, so a reading taken once they
   are in the panel misses it, wherever on the page it is taken for. A surface that claims
   every key, as Go-to does, ends as they step in, so its reading is passed over. Whether
   focus showed on the held place is read the same way, from before they stepped in. */
import { Atom, Option } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { readAtom } from "../base/state-atom.js";
import { focused, onLocationChange, pressLed, shownFocusAtom } from "../dom/focus.js";
import { locatedIn } from "../dom/keyboard/key-location.js";

import { keyReading } from "../dom/keyboard/shown-keys.js";
import { onPress } from "../dom/press.js";
import { readPlace } from "../records/history.js";
import { pagePlace } from "../records/walks.js";
import { inPanel, PANEL_SCOPE, underPanel } from "./panel-nodes.js";

export const placeBefore = () => pagePlace.peek()?.held ?? null;
/** What `?` listed where the user stood as they stepped into the panel (the header). */
export const commandsBefore                                   = Atom.make(
  (get)                        => {
    const now = keyReading(get);
    return !now ||
      locatedIn(now.input.location, PANEL_SCOPE) ||
      now.input.scopes.some(({ claims }) => claims === "all")
      ? Option.getOrElse(get.self                       (), () => [])
      : now.reading.commands;
  },
);
// Where the user's focus last showed outside the panel, or null once they stood there
// unringed. A step into the panel is heard after focus has left the node it names.
let shownOutside                 = null;
const readShown = () => {
  const at = focused(readAtom);
  if (at && at !== document.body && !underPanel(at))
    shownOutside = readAtom(shownFocusAtom);
};
const keep = (at                 ) =>
  pagePlace.set({
    held: at ? readPlace(at, shownOutside === at) : readPlace(),
    stands: inPanel,
  });

/** Follows the user stepping into the panel while its box stands. */
export function followPagePlace() {
  // A press is read before it moves focus, which may put away what held the place.
  let pressed = false;
  const stopPresses = onPress((_start, [origin]) => {
    pressed = origin instanceof Node && underPanel(origin);
    if (pressed && !inPanel()) keep();
  });
  // Stepping in from nowhere but by a press holds no place. A row the panel just took
  // away came from the panel, though it is no longer under it, and changes nothing.
  const stop = onLocationChange((node, _cause, left) => {
    if (!underPanel(node)) return;
    if (!left && !(pressed && pressLed())) pagePlace.set(null);
    else if (left?.isConnected && !underPanel(left)) keep(left);
  });
  const unfollow = documentRuntime.registry.mount(commandsBefore);
  readShown();
  const unshown = documentRuntime.registry.subscribe(shownFocusAtom, readShown);
  return () => {
    unshown();
    unfollow();
    stop();
    stopPresses();
    pagePlace.set(null);
  };
}
