/* Compiled from on-screen-keyboard.ts by build/typescript.mjs; edit that file. */ /* The room an on-screen keyboard takes at the window's foot where the browser draws it
 * over the page and leaves the window its height, as Safari does before iOS 27.3
 * (browser-support.md). `--lf-keyboard` states it on the root, and `--lf-safe-bottom`
 * (tokens.css) counts it, so what Leaf fixes at the window's foot stands above the
 * keyboard, and a comment box keeps to the room that leaves (dom/geometry.js,
 * `shownWindow`). A browser that shortens the window instead leaves nothing to state.
 *
 * Safari can also pan the window up behind the keyboard, as when the user scrolls, which
 * brings that much of the window's foot back into view. Pinch zoom shrinks the visible
 * viewport with no keyboard up, so while it is zoomed nothing is stated. */
import { coarsePointer } from "../base/pointer.js";
import { removeRuntimeRootStyle, setRuntimeRootStyle } from "../state/root-state.js";
import { windowHeight } from "../lib/scroll-range.js";
import { announceRoom, layoutWindow } from "./geometry.js";

let stated = 0;
const stateKeyboard = (visual                ) => {
  const covered =
    coarsePointer.matches && windowHeight() < layoutWindow().bottom
      ? Math.max(0, Math.round(innerHeight - visual.offsetTop - visual.height))
      : 0;
  if (covered === stated) return;
  stated = covered;
  const root = document.documentElement;
  if (covered) setRuntimeRootStyle(root, "--lf-keyboard", `${covered}px`);
  else removeRuntimeRootStyle(root, "--lf-keyboard");
};

export function watchOnScreenKeyboard() {
  const visual = window.visualViewport;
  if (!visual) return;
  // The page's scroll too: Safari moves what is fixed as it scrolls to a field, and tells
  // the visible viewport of the last of it only sometimes.
  for (const type of ["scroll", "scrollend"])
    for (const target of [visual, document])
      target.addEventListener(type, () => stateKeyboard(visual), { passive: true });
  visual.addEventListener("resize", () => {
    stateKeyboard(visual);
    announceRoom();
  });
}
