/* Compiled from on-screen-keyboard.ts by build/typescript.mjs; edit that file. */ /* The room an on-screen keyboard takes at the window's foot where the browser draws it
 * over the page and leaves the window its height, as Safari does before iOS 27.3
 * (browser-support.md). `--lf-keyboard` states it on the root, and `--lf-safe-bottom`
 * (tokens.css) counts it, so what Leaf fixes at the window's foot stands above the
 * keyboard, and a comment box keeps to the room that leaves (dom/geometry.js,
 * `shownWindow`). A browser that shortens the window instead has it stand there already.
 *
 * Safari can also pan the window up behind the keyboard, as when the user scrolls, which
 * brings that much of the window's foot back into view. `--lf-keyboard-height` states the
 * keyboard's height wherever the window is panned, by which the panel stays behind it
 * while the user types on the page (floating-panel.css). In a window the browser
 * shortened, the panel stays past the foot by `--lf-panel-below` instead.
 *
 * Once nothing that takes typing holds focus the keyboard goes, and the window grows back
 * a moment later. What Leaf places in that moment, such as the thread a sent comment
 * opens, stands where it will without the keyboard. Pinch zoom shrinks the visible
 * viewport with no keyboard up, so while it is zoomed nothing is stated. */
import { Atom, AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { removeRuntimeRootStyle, setRuntimeRootStyle } from "../state/root-state.js";
import { registered } from "../lib/effect-helpers.js";
import { coarsePointer } from "../base/pointer.js";
import { cancelAnimation, nextAnimation, nextRender } from "../lib/frame-pass.js";
import { MAC } from "../lib/keys.js";
import { windowHeight } from "../lib/scroll-range.js";
import { typesText } from "./focus-targets.js";
import { focused } from "./focus.js";
import { clickOwed } from "./press.js";
import {
  layoutWindow,
  setAboveKeyboard,
  stuckBox,
  visualViewport,
} from "./geometry.js";

// What keeps the keyboard up. A page in a frame says nothing of what it has focused, so a
// frame counts.
const typingAtom = Atom.make((get) => {
  const at = focused(get);
  return typesText(at) || at instanceof HTMLIFrameElement;
});
const clickOwedAtom = Atom.make(clickOwed);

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
    let across = 0;
    let shortened = false;
    // Safari can move the window behind the keyboard after the last event it sends, so while
    // one is up each frame reads where it stands. Seen on iOS 27.2 in the simulator, where
    // the panel's row came to rest 100px low. Once Safari sends an event for that move, its
    // `scroll` on the visible viewport can take this loop's place.
    const follow = () => {
      const { right, bottom } = layoutWindow();
      const height = windowHeight();
      const typing = registry.get(typingAtom);
      up = height < bottom;
      // A tap on a control moves focus to it before its click, which has to find it where
      // it was. A press as the keyboard goes brings nothing back.
      stands = up && (typing || (stands && registry.get(clickOwedAtom)));
      cancelAnimation(frame);
      if (stands) frame = nextAnimation(follow);
      // About a second after the keyboard rises, iOS 27.2 gives the height above it again as
      // if the bar Safari draws over the page there covered nothing. So the least height
      // since the keyboard came up holds until it goes or the window turns.
      least = up && right === across ? Math.min(least, height) : height;
      across = right;
      setAboveKeyboard(stands ? least : Infinity, up && !stands);
      state(
        "--lf-keyboard",
        stands ? Math.round(least + visualViewport.offsetTop) : null,
      );
      state("--lf-keyboard-height", stands ? Math.round(least) : null);
      // A phone's keyboard leaves at most half the screen, and Safari's own bars take a
      // quarter of it with the phone on its side. The window stays short for a moment
      // after the typing ends, as the keyboard goes.
      shortened =
        coarsePointer.matches &&
        bottom < 0.6 * window.outerHeight &&
        (typing || shortened);
      state("--lf-panel-below", shortened ? 0 : null);
    };
    yield* registered(() => {
      visualViewport.addEventListener("resize", follow);
      const stops = [
        registry.subscribe(typingAtom, () => up && follow()),
        registry.subscribe(clickOwedAtom, (owed) => {
          // A window still short at a press with nothing typed in has no keyboard.
          const split = shortened && owed && !registry.get(typingAtom);
          if (split) shortened = false;
          if (stands || split) follow();
        }),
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
 * scroll can't move, and leaves the page there once the keyboard goes. It reads where the
 * element stands as the tap ends, before the next frame. So until that frame, which draws
 * the field in its place, the element stands midway down, pressed flat enough to fit
 * there. Nothing says how tall the keyboard will be: an iPhone's, with Safari's bar over
 * it, leaves about 44% of the screen's height, which Page Zoom makes fewer of the page's
 * pixels. Where that is wrong, the page moves by half the error. */
export function holdPage(field             , editable             ) {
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
