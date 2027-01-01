/* The room an on-screen keyboard takes at the window's foot. A phone's browser draws the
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
 * viewport too, which moves nothing: what stands on the keyboard is zoomed with the page. */
import { Atom, AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { removeRuntimeRootStyle, setRuntimeRootStyle } from "../state/root-state.js";
import { createStateAtom } from "../base/state-atom.js";
import { registered } from "../lib/effect-helpers.js";
import { embedParentOrigin } from "../base/embed-host.js";
import { coarsePointer } from "../base/pointer.js";
import { cancelAnimation, nextAnimation, nextRender } from "../lib/frame-pass.js";
import { MAC } from "../lib/keys.js";
import { windowHeight } from "../shared/scroll-range.js";
import { isHTML, renderedParent } from "../shared/shadow-tree.js";
import { TEXT_FIELD } from "./control-selectors.js";
import { typesText } from "./focus-targets.js";
import { focused, inFrameAtom } from "./focus.js";
import { clickOwed } from "./press.js";
import {
  fixedInWindow,
  layoutWindow,
  setAboveKeyboard,
  stuckBox,
  visualViewport,
} from "./geometry.js";

/** Whether focus is where it keeps a keyboard up. A page in a frame says nothing of what
 *  it has focused, so a frame counts. */
export const typingAtom = Atom.make(
  (get) => typesText(focused(get)) || get(inFrameAtom),
);
const clickOwedAtom = Atom.make(clickOwed);
const embeddedAtom = Atom.make((get) => embedParentOrigin(get) !== null);
/** The text field the user is in, unless it is Leaf's own: what takes focus there stands in
 *  a closed root, so that field holds the page itself (text-field.ts). */
const fieldAtom = Atom.make((get) => {
  const at = focused(get);
  return isHTML(at) && typesText(at) && !at.matches(TEXT_FIELD) ? at : null;
});

type KeyboardRoom = { readonly start: number; readonly height: number };
const above = createStateAtom<KeyboardRoom | null>(null, {
  equals: (a, b) => a?.start === b?.start && a?.height === b?.height,
});
/** What a standing keyboard leaves of the window: how far down it starts, which is as far
 *  as Safari has panned the window up, and its height. */
export const aboveKeyboardAtom = above.atom;

export const onScreenKeyboardLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    let frame = 0;
    // How far Safari has panned the window up, less what pinch zoom pans.
    let panned = 0;
    let up = false;
    let stands = false;
    let first = Infinity;
    const stated = new Map<string, number | null>();
    // Safari folds its toolbar as the page scrolls. What is fixed then stands in the taller
    // window `dvh` gives, while `clientHeight` stays the shorter one.
    const state = (name: string, foot: number | null) => {
      if (foot === (stated.get(name) ?? null)) return;
      stated.set(name, foot);
      const root = document.documentElement;
      if (foot === null) removeRuntimeRootStyle(root, name);
      else setRuntimeRootStyle(root, name, `max(0px, 100dvh - ${foot}px)`);
    };
    // Safari can move the window behind the keyboard after the last event it sends, so while
    // one is up each frame reads where it stands. Seen on iOS 27.2 in the simulator, where
    // the panel's row came to rest 100px low. Once Safari sends an event for that move, its
    // `scroll` on the visible viewport can take this loop's place.
    const follow = () => {
      const { right, bottom } = layoutWindow();
      const given = windowHeight();
      const was = up;
      up = given < bottom;
      // About a second after the keyboard rises, iOS 27.2 can give the height above it again
      // as if the bar Safari draws over the page there covered nothing. So the height given
      // as the keyboard came up holds against a later rise, and an emoji keyboard, which is
      // taller, still takes its room and gives it back. A rise past a quarter of the window
      // is more than that bar, as a phone turned upright gives it: for its first second it
      // still gives the height it had on its side.
      if (!was || given > first + bottom / 4) first = given;
      const height = Math.min(first, given);
      if (visualViewport.width > right - 1) panned = visualViewport.offsetTop;
      // A tap on a control moves focus to it before its click, which has to find it where
      // it was. A press as the keyboard goes brings nothing back.
      stands =
        up && (registry.get(typingAtom) || (stands && registry.get(clickOwedAtom)));
      cancelAnimation(frame);
      if (stands) frame = nextAnimation(follow);
      setAboveKeyboard(stands ? height : Infinity, up && !stands);
      state("--lf-keyboard", stands ? Math.round(height + panned) : null);
      state("--lf-keyboard-height", stands ? Math.round(height) : null);
      above.set(stands ? { start: panned, height } : null);
    };
    yield* registered(() => {
      // Safari raises its keyboard again for the field focused as the user comes back to
      // the page, with no `focusin` to hold the page by (`holdPage`), and scrolls the page
      // away from where they read. So a held field gives focus up as the page hides, and
      // the keyboard rises on their next tap.
      const release = () => {
        const at = focused((atom) => registry.get(atom));
        if (
          MAC &&
          stands &&
          document.visibilityState === "hidden" &&
          isHTML(at) &&
          heldOver(at)
        )
          at.blur();
      };
      document.addEventListener("visibilitychange", release);
      visualViewport.addEventListener("resize", follow);
      const stops = [
        registry.subscribe(typingAtom, () => up && follow()),
        registry.subscribe(clickOwedAtom, () => stands && follow()),
        registry.subscribe(fieldAtom, (field) => field && holdPage(field)),
        // A finger past the end of a page in Fleet would otherwise slide Fleet's window up
        // behind the keyboard, and its bar out of sight.
        registry.subscribe(
          embeddedAtom,
          (embedded) => {
            const root = document.documentElement;
            if (embedded) setRuntimeRootStyle(root, "overscroll-behavior-y", "none");
          },
          { immediate: true },
        ),
      ];
      follow();
      return () => {
        document.removeEventListener("visibilitychange", release);
        visualViewport.removeEventListener("resize", follow);
        for (const stop of stops) stop();
        cancelAnimation(frame);
      };
    });
  }),
);

// Whether `node` stands in a box fixed over the page, to the window or to an anchor.
const fixedOver = (node: Element) => {
  for (let at: Element | null = node; at; at = renderedParent(at))
    if (fixedInWindow(at)) return true;
  return false;
};
const heldOver = (node: Element) => Boolean(stuckBox(node) || fixedOver(node));

/** Keep the page still as the keyboard rises for `field`, whose `editable` is taking
 * focus.
 *
 * An iPhone's or iPad's browser scrolls the page until the focused element stands midway
 * down the window the keyboard leaves, even in a box fixed over the page, and leaves the
 * page there once the keyboard goes. That scroll can't move a box fixed to the window, and
 * carries one anchored in the page off with the words it stands beside, which Leaf brings
 * back as far as they need (readings/off-flow.ts, `revealOnShrink`). As that scroll ends it
 * can also undo one made meanwhile to a box around the field, such as a playground's
 * settings, which then hides the field (seen on iOS 27.2). Safari reads where the element
 * stands as the tap ends, before the next frame. So until that frame, which draws the
 * field in its place, the element stands midway down, pressed flat enough to fit there.
 * Nothing says how tall the keyboard will be: an iPhone's, with Safari's bar over it,
 * leaves about 44% of the screen's height, which Page Zoom makes fewer of the page's
 * pixels. Where that is wrong, the page moves by half the error. Safari scrolls no further
 * up than the page's start, though. So in a page that stands there, or one that Fleet or the
 * inbox frames, the element stands near the top, which leaves room for that error and for
 * the host's bar over the frame. */
export function holdPage(field: HTMLElement, editable = field) {
  // Focus can leave a field and come back before the frame, and then it is held already.
  if (!MAC || !coarsePointer.matches || field.style.transform || !heldOver(field))
    return;
  const left = Math.floor((window.screen.height * 0.44) / visualViewport.scale);
  const high = window.parent === window ? scrollY === 0 : embedParentOrigin() !== null;
  const middle = Math.min(windowHeight(), left) / (high ? 32 : 2);
  const { top, height } = field.getBoundingClientRect();
  const box = editable.getBoundingClientRect();
  const flat = Math.min(1, middle / box.height);
  const center = top + height / 2;
  const away = box.top + box.height / 2 - center;
  field.style.transform = `translateY(${middle - center - flat * away}px) scaleY(${flat})`;
  nextRender(() => (field.style.transform = ""));
}
