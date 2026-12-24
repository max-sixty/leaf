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
import { declareCover, layoutWindow, visualViewport } from "./geometry.js";

export function watchOnScreenKeyboard() {
  let following = false;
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
  // About a second after the keyboard rises, iOS 27.2 gives the height above it again as if
  // the bar Safari draws over the page there covered nothing. So the least height since the
  // keyboard came up holds until it goes or the window turns, and what Safari adds to it
  // is under that bar.
  const above = () => {
    const { right, bottom } = layoutWindow();
    const height = windowHeight();
    if (height === bottom || right !== across) least = Infinity;
    across = right;
    return (least = Math.min(least, height));
  };
  declareCover(document.createElement("div"), () => {
    const top = above();
    const bottom = windowHeight();
    return top < bottom ? { left: 0, top, right: across, bottom } : null;
  });
  // Safari can move the window behind the keyboard after the last event it sends, so while
  // one is up each frame reads where it stands. Seen on iOS 27.2 in the simulator, where
  // the panel's row came to rest 100px low. Once Safari sends an event for that move, its
  // `scroll` on the visible viewport can take this loop's place.
  const follow = () => {
    const height = above();
    following = height < layoutWindow().bottom;
    if (following) nextAnimation(follow);
    state(
      "--lf-keyboard",
      following ? Math.round(height + visualViewport.offsetTop) : null,
    );
    state("--lf-keyboard-height", following ? Math.round(height) : null);
  };
  visualViewport.addEventListener("resize", () => {
    if (!following) follow();
  });
  follow();
}
