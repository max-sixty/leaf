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
import { removeRuntimeRootStyle, setRuntimeRootStyle } from "../state/root-state.js";
import { nextAnimation } from "../lib/frame-pass.js";
import { windowHeight } from "../lib/scroll-range.js";
import { layoutWindow, visualViewport } from "./geometry.js";

export function watchOnScreenKeyboard() {
  let following = false;
  const stated = new Map                ();
  const state = (name        , height        ) => {
    if (height === (stated.get(name) ?? 0)) return;
    stated.set(name, height);
    const root = document.documentElement;
    if (height) setRuntimeRootStyle(root, name, `${height}px`);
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
    const covered = Math.round(keyboard - visualViewport.offsetTop);
    state("--lf-keyboard", Math.max(0, covered));
    state("--lf-keyboard-height", Math.round(keyboard));
  };
  visualViewport.addEventListener("resize", () => {
    if (!following) follow();
  });
  follow();
}
