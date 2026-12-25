/* Compiled from on-screen-keyboard.ts by build/typescript.mjs; edit that file. */ /* The room an on-screen keyboard takes at the window's foot. A phone's browser draws the
 * keyboard over the page and leaves the window its height, unless the page's viewport
 * asks it to shorten the window (`interactive-widget`). Leaf doesn't ask, since a
 * shortened window doesn't say that a keyboard is up. `--lf-keyboard` states the room on
 * the root, and `--lf-safe-bottom` (tokens.css) counts it, so what Leaf fixes at the
 * window's foot stands above the keyboard, and a comment box keeps to the room that
 * leaves (dom/geometry.js, `shownWindow`).
 *
 * Safari can also pan the window up behind the keyboard, as when the user scrolls, which
 * brings that much of the window's foot back into view. `--lf-keyboard-height` states the
 * keyboard's height wherever the window is panned, by which the panel stays behind it
 * (floating-panel.css).
 *
 * Once nothing that takes typing holds focus the keyboard goes, and the window grows back
 * a moment later. What Leaf places in that moment, such as the thread a sent comment
 * opens, stands where it will without the keyboard. Pinch zoom shrinks the visible
 * viewport with no keyboard up, so while it is zoomed nothing is stated. */
import { Atom, AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { removeRuntimeRootStyle, setRuntimeRootStyle } from "../state/root-state.js";
import { createStateAtom } from "../base/state-atom.js";
import { registered } from "../lib/effect-helpers.js";
import { coarsePointer } from "../base/pointer.js";
import { cancelAnimation, nextAnimation, nextRender } from "../lib/frame-pass.js";
import { MAC } from "../lib/keys.js";
import { windowHeight } from "../lib/scroll-range.js";
import { isHTML } from "../lib/shadow-tree.js";
import { TEXT_FIELD } from "./control-selectors.js";
import { typesText } from "./focus-targets.js";
import { focused } from "./focus.js";
import { clickOwed } from "./press.js";
import {
  layoutWindow,
  setAboveKeyboard,
  stuckBox,
  visualViewport,
} from "./geometry.js";

/** Whether focus is where it keeps a keyboard up. A page in a frame says nothing of what
 *  it has focused, so a frame counts. */
export const typingAtom = Atom.make((get) => {
  const at = focused(get);
  return typesText(at) || at instanceof HTMLIFrameElement;
});
const clickOwedAtom = Atom.make(clickOwed);
/** The text field the user is in, unless it is Leaf's own: what takes focus there stands in
 *  a closed root, so that field holds the page itself (text-field.ts). */
const fieldAtom = Atom.make((get) => {
  const at = focused(get);
  return isHTML(at) && typesText(at) && !at.matches(TEXT_FIELD) ? at : null;
});

const above = createStateAtom               (null);
/** The height the keyboard leaves above it, and null with none standing. */
export const aboveKeyboardAtom = above.atom;

export const onScreenKeyboardLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    let frame = 0;
    let up = false;
    let stands = false;
    const stated = new Map                       ();
    // Safari folds its toolbar as the page scrolls. What is fixed then stands in the taller
    // window `dvh` gives, while `clientHeight` stays the shorter one.
    const state = (name        , foot               ) => {
      if (foot === (stated.get(name) ?? null)) return;
      stated.set(name, foot);
      const root = document.documentElement;
      if (foot === null) removeRuntimeRootStyle(root, name);
      else setRuntimeRootStyle(root, name, `max(0px, 100dvh - ${foot}px)`);
    };
    let least = Infinity;
    // Safari can move the window behind the keyboard after the last event it sends, so while
    // one is up each frame reads where it stands. Seen on iOS 27.2 in the simulator, where
    // the panel's row came to rest 100px low. Once Safari sends an event for that move, its
    // `scroll` on the visible viewport can take this loop's place.
    const follow = () => {
      const { bottom } = layoutWindow();
      const height = windowHeight();
      up = height < bottom;
      // A tap on a control moves focus to it before its click, which has to find it where
      // it was. A press as the keyboard goes brings nothing back.
      stands =
        up && (registry.get(typingAtom) || (stands && registry.get(clickOwedAtom)));
      cancelAnimation(frame);
      if (stands) frame = nextAnimation(follow);
      // About a second after the keyboard rises, iOS 27.2 gives the height above it again as
      // if the bar Safari draws over the page there covered nothing. So the least height
      // since the keyboard came up holds. A rise past a quarter of the window is more than
      // that bar, as a phone turned upright gives it: for its first second it still gives
      // the height it had on its side.
      least = up && height < least + bottom / 4 ? Math.min(least, height) : height;
      setAboveKeyboard(stands ? least : Infinity, up && !stands);
      state(
        "--lf-keyboard",
        stands ? Math.round(least + visualViewport.offsetTop) : null,
      );
      state("--lf-keyboard-height", stands ? Math.round(least) : null);
      above.set(stands ? least : null);
    };
    yield* registered(() => {
      visualViewport.addEventListener("resize", follow);
      const stops = [
        registry.subscribe(typingAtom, () => up && follow()),
        registry.subscribe(clickOwedAtom, () => stands && follow()),
        registry.subscribe(fieldAtom, (field) => field && holdPage(field)),
      ];
      follow();
      return () => {
        visualViewport.removeEventListener("resize", follow);
        for (const stop of stops) stop();
        cancelAnimation(frame);
      };
    });
  }),
);

/** Keep the page still as the keyboard rises for `field`, whose `editable` is taking
 * focus.
 *
 * An iPhone's or iPad's browser scrolls the page until the focused element stands midway
 * down the window the keyboard leaves, even in a box fixed to the window, which that
 * scroll can't move, and leaves the page there once the keyboard goes. As that scroll ends
 * it can also undo one made meanwhile to a box around the field, such as a playground's
 * settings, which then hides the field (seen on iOS 27.2). It reads where the element
 * stands as the tap ends, before the next frame. So until that frame, which draws the
 * field in its place, the element stands midway down, pressed flat enough to fit there.
 * Nothing says how tall the keyboard will be: an iPhone's, with Safari's bar over it,
 * leaves about 44% of the screen's height, which Page Zoom makes fewer of the page's
 * pixels. Where that is wrong, the page moves by half the error. */
export function holdPage(field             , editable = field) {
  // Focus can leave a field and come back before the frame, and then it is held already.
  if (!MAC || !coarsePointer.matches || field.style.transform || !stuckBox(field))
    return;
  const left = Math.floor((window.screen.height * 0.44) / visualViewport.scale);
  const middle = Math.min(windowHeight(), left) / 2;
  const { top, height } = field.getBoundingClientRect();
  const box = editable.getBoundingClientRect();
  const flat = Math.min(1, middle / box.height);
  const centre = top + height / 2;
  const away = box.top + box.height / 2 - centre;
  field.style.transform = `translateY(${middle - centre - flat * away}px) scaleY(${flat})`;
  nextRender(() => (field.style.transform = ""));
}
