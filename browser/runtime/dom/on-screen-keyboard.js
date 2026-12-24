/* Compiled from on-screen-keyboard.ts by build/typescript.mjs; edit that file. */ /* The room an on-screen keyboard takes at the window's foot where the browser draws it
 * over the page and leaves the window its height, as Safari does before iOS 27.3
 * (browser-support.md). `--lf-keyboard` states it on the root, and `--lf-safe-bottom`
 * (tokens.css) counts it, so what Leaf fixes at the window's foot stands above the
 * keyboard, and a comment box keeps to the room that leaves (dom/geometry.js,
 * `shownWindow`). A browser that shortens the window instead leaves nothing to state.
 *
 * Safari can also pan the window up behind the keyboard, as when the user scrolls, which
 * brings that much of the window's foot back into view. `--lf-keyboard-height` states the
 * keyboard's height wherever the window is panned, by which the panel stays behind it
 * (floating-panel.css). Pinch zoom shrinks the visible viewport with no keyboard up, so
 * while it is zoomed nothing is stated. */
import { coarsePointer } from "../base/pointer.js";
import { removeRuntimeRootStyle, setRuntimeRootStyle } from "../state/root-state.js";
import { cancelAnimation, nextAnimation, nextFrame } from "../lib/frame-pass.js";
import { MAC } from "../lib/keys.js";
import { windowHeight } from "../lib/scroll-range.js";
import {
  layoutWindow,
  setAboveKeyboard,
  stuckBox,
  visualViewport,
} from "./geometry.js";

export function watchOnScreenKeyboard() {
  let frame = 0;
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
  let across = 0;
  // Safari can move the window behind the keyboard after the last event it sends, so while
  // one is up each frame reads where it stands. Seen on iOS 27.2 in the simulator, where
  // the panel's row came to rest 100px low. Once Safari sends an event for that move, its
  // `scroll` on the visible viewport can take this loop's place.
  const follow = () => {
    const { right, bottom } = layoutWindow();
    const height = windowHeight();
    const up = height < bottom;
    cancelAnimation(frame);
    if (up) frame = nextAnimation(follow);
    // About a second after the keyboard rises, iOS 27.2 gives the height above it again as
    // if the bar Safari draws over the page there covered nothing. So the least height
    // since the keyboard came up holds until it goes or the window turns.
    least = up && right === across ? Math.min(least, height) : height;
    across = right;
    setAboveKeyboard(up ? least : Infinity);
    state("--lf-keyboard", up ? Math.round(least + visualViewport.offsetTop) : null);
    state("--lf-keyboard-height", up ? Math.round(least) : null);
  };
  visualViewport.addEventListener("resize", follow);
  follow();
}

/** Keep the page still as the keyboard rises for `field`, which has just taken focus.
 *
 * An iPhone's or iPad's browser scrolls the page until the caret stands midway down the
 * window the keyboard leaves, even where the caret is in a box fixed to the window,
 * which that scroll can't move, and leaves the page there once the keyboard goes. It
 * reads the caret where the first frame after the focus draws it. So for that frame the
 * field stands where its caret is midway down already. Nothing says how tall the
 * keyboard will be: an iPhone's, with Safari's bar over it, leaves about 44% of the
 * screen's height. Where that is wrong, the page moves by half the error. */
export function holdPage(field                                    ) {
  if (!MAC || !coarsePointer.matches || !stuckBox(field)) return;
  nextFrame(() => {
    const { top, bottom } = field.caretBox;
    const middle = Math.min(windowHeight(), window.screen.height * 0.44) / 2;
    const authored = field.style.translate;
    field.style.translate = `0 ${middle - (top + bottom) / 2}px`;
    nextFrame(() => (field.style.translate = authored));
  });
}
