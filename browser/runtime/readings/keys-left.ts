/* Where the user's keys were on the page as they went into Leaf's chrome, which every
   layer there hands them back to as it closes: the floating panel (panel/panel-nav.ts,
   `leavePanel`), the comment box (composing/box.ts, `returnPlaces`) and a thread's card
   (margin-projection.ts). Each asks `keysLeft` and lands them by its own rule where it
   names nothing. */
import { AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { type AtomRead, createStateAtom } from "../base/state-atom.js";
import { inChrome } from "../base/ui-marks.js";
import { keysStartAt, lastPlace, onLocationChange } from "../dom/focus.js";
import { drawn } from "../dom/focus-targets.js";
import { clippedPlace, outOfWindow, placeBox } from "../dom/geometry.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { registered } from "../lib/effect-helpers.js";
import { selectedPanel } from "../shared/controls.js";
import { closestAcross, renderedUnder } from "../shared/shadow-tree.js";

// The control the user's keys started from in a widget, then the widget, which stands
// where a redraw replaced the control. It follows them on the page and stands while they
// are in Leaf's chrome, since a comment passes through a box there before its thread opens.
const left = createStateAtom<readonly Element[]>([]);

/** The control in a widget the user left for Leaf's chrome, else the widget, while the
 *  page still shows it, and where `within` is given, inside that. A selected tab is inside
 *  what its panel is, which it names. */
export const keysLeft = (get: AtomRead, within: Element | null = null) =>
  get(left.atom).find((at) => {
    const inside = [at, selectedPanel(at)].some((node) => renderedUnder(node, within));
    if (!drawn(at) || (within && !inside)) return false;
    const box = placeBox(at);
    return !outOfWindow(box) && clippedPlace(at, new Map(), box);
  }) ?? null;

export const keysLeftLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const follow = () => {
      const at = registry.get(keysStartAt);
      if (inChrome(at)) return;
      const widget = closestAcross(at, `[${KEY_SCOPE}]`);
      left.set(at && widget ? [at, widget] : []);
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
