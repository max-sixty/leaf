/* Where the user's keys were on the page as they went into Leaf's chrome, which the
   floating panel, the comment box and a thread's card hand them back to as they close.
   Each lands them by its own rule where `keysLeft` names nothing. */
import { AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { type AtomRead, createStateAtom } from "../base/state-atom.js";
import { inChrome } from "../base/ui-marks.js";
import { keysStartAt, lastPlace, onLocationChange } from "../dom/focus.js";
import { drawn, onLentStop } from "../dom/focus-targets.js";
import { clippedPlace, outOfWindow, placeBox } from "../dom/geometry.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { registered } from "../lib/effect-helpers.js";
import { selectedPanel } from "../shared/controls.js";
import { closestAcross, renderedUnder } from "../shared/shadow-tree.js";

// The control the user's keys started from in a widget, then the widget, which stands
// where a redraw replaced the control. A place that takes focus only by the stop Leaf lends
// it, as a question `q` reaches does, is no control: a user put back on it would answer
// the question with their next digit. The widget whose control they were just on is still
// theirs on such a stop, as where a redraw took that control and they came back to the widget.
const left = createStateAtom<readonly Element[]>([]);

/** Whether the user is on a control in a widget, whose keys they are using. */
export const usingKeys = (get: AtomRead) => get(left.atom)[0] === get(keysStartAt);

/** The control in a widget the user left for Leaf's chrome, else the widget, while the
 *  page still shows it, and where `about` is given, inside that, or inside the widget it is
 *  a part of where it takes no focus, as a caption does. A selected tab is inside what its
 *  panel is, which it names. */
export const keysLeft = (get: AtomRead, about: Element | null = null) => {
  const within = about?.hasAttribute("tabindex")
    ? about
    : (closestAcross(about, `[${KEY_SCOPE}]`) ?? about);
  return (
    get(left.atom).find((at) => {
      const inside = [at, selectedPanel(at)].some((node) =>
        renderedUnder(node, within),
      );
      if (!drawn(at) || (within && !inside)) return false;
      const box = placeBox(at);
      return !outOfWindow(box) && clippedPlace(at, new Map(), box);
    }) ?? null
  );
};

export const keysLeftLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const follow = () => {
      const at = registry.get(keysStartAt);
      if (inChrome(at)) return;
      const widget = closestAcross(at, `[${KEY_SCOPE}]`);
      const theirs = at && (!onLentStop(at) || registry.get(left.atom).includes(at));
      left.set(theirs && widget ? [at, widget] : []);
    };
    // A press can move the keys with no focus move, as on a button in Safari. Focus that
    // leaves a node for nothing waits for its cause: a box that a send took down dropped
    // the user, who went nowhere.
    yield* registered(() =>
      registry.subscribe(keysStartAt, (at) => {
        if (at !== document.body || !lastPlace().node) follow();
      }),
    );
    yield* registered(() =>
      onLocationChange((_node, cause) => {
        if (cause !== "drop") follow();
      }),
    );
  }),
);
