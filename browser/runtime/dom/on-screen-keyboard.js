/* Compiled from on-screen-keyboard.ts by build/typescript.mjs; edit that file. */ /* The room an on-screen keyboard takes at the window's foot where the browser draws it
 * over the page and leaves the window its height, as Safari does before iOS 27.3
 * (browser-support.md). `--lf-keyboard` states it on the root, and `--lf-safe-bottom`
 * (tokens.css) counts it, so what Leaf fixes at the window's foot stands above the
 * keyboard, and a comment box keeps to the room that leaves (dom/geometry.js,
 * `shownWindow`). A browser that shortens the window instead leaves nothing to state.
 *
 * Safari can also pan the window up behind the keyboard, as when the user scrolls or a box
 * takes focus, which brings that much of the window's foot back into view and takes as
 * much of its top out of it. `--lf-window-pan` states that, and the floating panel counts it
 * while the user types there (floating-panel.css), so a panel at the window's top stands
 * where the user sees it. Pinch zoom shrinks the visible viewport with no keyboard up, so
 * while it is zoomed nothing is stated. */
import { removeRuntimeRootStyle, setRuntimeRootStyle } from "../state/root-state.js";
import { nextAnimation } from "../lib/frame-pass.js";
import { windowHeight } from "../lib/scroll-range.js";
import { layoutWindow, visualViewport } from "./geometry.js";

export function watchOnScreenKeyboard() {
  let following = false;
  const stated = { "--lf-keyboard": 0, "--lf-window-pan": 0 };
  const state = (name                     , length        ) => {
    const px = Math.max(0, Math.round(length));
    if (px === stated[name]) return;
    stated[name] = px;
    const root = document.documentElement;
    if (px) setRuntimeRootStyle(root, name, `${px}px`);
    else removeRuntimeRootStyle(root, name);
  };
  // Safari can move the window behind the keyboard after the last event it sends, so while
  // one is up each frame reads where it stands. Seen on iOS 27.2 in the simulator, where
  // the panel's row came to rest 100px low. Once Safari sends an event for that move, its
  // `scroll` on the visible viewport can take this loop's place.
  const follow = () => {
    const keyboard = layoutWindow().bottom - windowHeight();
    following = keyboard > 0;
    if (following) nextAnimation(follow);
    const pan = following ? visualViewport.offsetTop : 0;
    state("--lf-keyboard", keyboard - pan);
    state("--lf-window-pan", pan);
  };
  visualViewport.addEventListener("resize", () => {
    if (!following) follow();
  });
  follow();
}
