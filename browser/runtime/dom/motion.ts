// Arrival is not a gesture. Restored design-mode, widget, and
// reading-position state appears at rest. `motion` plays nothing before
// `data-lf-presented`, and theme transitions use the same presentation stamp.
//
// After presentation, a decided `lf-suggestion` slot folds away through `foldBlock`.
//
// Code that measures layout once a change has drawn—such as `holdUserPlace`
// (readings/user-place.js), `fit` (records/thread/answers.js), and
// `landSend` (records/thread/reply-landing.js)—reads a new node in the frame that
// inserts it. If an arrival animation starts `block-size` or `height` from zero before
// those readers run, they measure the collapsed height, and the place they hold or the
// answer they scroll to shifts as the node grows. Arrival motion keeps final size
// readable when those readers run. It can mark arrival with colour, opacity or a
// transform (`arrivalTint` in records/thread/messages.js, `backgroundFlash` here). It
// can unfold height only after those readers have measured the settled layout, and only
// on a surface where the unfold can't move a place hold. Or a container tween can
// report its final height through `createHeightTransition`'s `targetHeight()` (read by
// `restRect()` in panel/box-motion.js). Each thread surface has its own layout reader, so
// test a change to arrival or container motion on every surface: the `-k new_reply`
// cases in tests/browser/test_render_floating_panel.py,
// tests/journeys/test_render_floating_panel.py,
// tests/browser/margin/test_card_reply.py and tests/journeys/margin/test_card_reply.py
// for the panel and margin card; and the `-k arriving` cases in
// tests/browser/threads/test_seated_threads.py, the `-k seat_send` cases in
// tests/browser/threads/test_composing.py and the `-k reply-above` cases in
// tests/journeys/test_page_holds_still.py for seated threads and place holds.
//
// Projection composes the complete final state before rendering. Ordered containers
// measure once around that composition and show one FLIP from the current layout to the
// final layout. A widget whose drag moves its own nodes defers its correction.

import { pagePresented } from "../base/page-paint.js";
import { inChrome } from "../base/ui-marks.js";
import { layoutChanged } from "../lib/widget-events.js";
import { motionEasing, motionTime } from "../lib/motion-timing.js";
import { elementBorderFrame } from "./element-axes.js";

// CSS handles its own motion preference. Scripted animations check it here.
const preference = matchMedia("(prefers-reduced-motion: reduce)");
// Each animation playing, and whether it glides (`GLIDES`).
const active = new Map<Animation, boolean>();
export const reducedMotion = () => preference.matches;
preference.addEventListener("change", (event) => {
  // Preference changes apply to motion already under the user as well as the next
  // gesture. Finishing reaches each caller's ordinary cleanup path; cancelling here
  // would reject `finished` and strand folds whose end state is installed there.
  if (event.matches) for (const played of [...active.keys()]) played.finish();
});

// Whether motion plays now, which `playMotion` asks before every animation. First replay
// happens behind the presentation boundary. Its state should be the first frame the
// user sees, not a motion from authored state they never saw; it collapses exactly as
// reduced motion does. This one shared check reaches folds and FLIP alike without a
// widget learning whether the page has been presented. A document with no rendering,
// such as a live sample's in a shut tab, shows no motion either, and Firefox computes
// no style there, so the motion tokens a caller reads would hand `animate` an empty
// curve and a NaN duration. A caller that must choose before it animates, such as one
// keeping an old view drawn only while it fades, asks this too.
export const motionPlays = () =>
  !reducedMotion() && pagePresented() && document.documentElement.checkVisibility();

// Web-Animations motion goes through here, so a user who asked for stillness is
// answered in one place rather than by each widget remembering the check: null under
// reduce, and a caller treats "no animation" and "animation finished" as the same
// state. Every motion this module plays shares one held-end-frame contract. A duration
// a caller passes in is still a number this module has no reason for; see browser/AGENTS.md's
// "Motion is brief and keeps the user oriented".
export const motion = (
  el: Element,
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  ms: number,
  options?: { readonly pseudoElement?: string },
) => playMotion(el, keyframes, { duration: ms, ...options });

// The properties that carry a box, and what stands in it, without resizing anything.
const GLIDES = ["translate", "transform", "scale", "rotate"];

// The same door with the runtime's own surfaces' further timing: the theme's one curve
// (`--lf-motion-ease`, styles/tokens.css) unless the caller names another (`easing`), as
// a tint does and a surface reading its own curve with lib/motion-timing.js's
// `motionEasing` does.
export function playMotion(
  el: Element,
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  {
    duration,
    easing,
    pseudoElement,
  }: {
    duration: number;
    easing?: string;
    pseudoElement?: string;
  },
) {
  if (!motionPlays()) return null;
  const first = (Array.isArray(keyframes) ? keyframes[0] : keyframes) ?? {};
  const played = el.animate(keyframes, {
    duration,
    easing: easing ?? motionEasing("--lf-motion-ease", el),
    fill: "both",
    ...(pseudoElement ? { pseudoElement } : {}),
  });
  active.set(
    played,
    !pseudoElement && !inChrome(el) && GLIDES.some((key) => key in first),
  );
  // It fills before its start too: Chrome can resolve an animation's start time a
  // fraction of a millisecond after the frame that first draws it, and without that fill
  // the frame would draw the element at its destination, the next one back at the first
  // keyframe.
  // Hold the last frame until the caller's direct `finished.then(cleanup)` has made
  // that frame true in DOM/CSS, then release the effect. The extra microtask is the
  // ordering: our reaction was registered first, so cancelling in it would expose the
  // unanimated box before the caller removed, hid or restated it. A presentation offset
  // such as a FLIP needs no cleanup because its underlying placement already is its last
  // frame; it still leaves no filled animation behind.
  // Cancellation is already the release, and the rejection arm consumes it so an
  // interrupted move reports no unhandled promise.
  played.finished.then(
    () =>
      queueMicrotask(() => {
        const glided = active.get(played);
        active.delete(played);
        played.cancel();
        // A CSS transition's end is an event the page can hear and this one's is not, so
        // the last of the glides ending together says that what stands beside them can be
        // placed again.
        const ending = [...active].some(
          ([other, glides]) => glides && other.playState === "finished",
        );
        if (glided && !ending) layoutChanged(el);
      }),
    () => active.delete(played),
  );
  return played;
}

// A cue supplies only its starting tint. Its target's live CSS owns the endpoint,
// so hover, theme changes and transparent surfaces never snap back when it ends. A box
// drawn inside the element that paints a background of its own, such as an option's
// row, would cover the element's tint, so it takes the tint too, and the whole element
// reads as one tinted box. Theirs end with the element's, which is the one returned.
// A flash lasts as long as the theme sets (`--lf-motion-flash`), whoever asks for it,
// so the page marks each arrival and change alike. It holds its tint a moment and then
// fades, on `ease`, where the curve a box moves on would take most of it in the
// first frames.
export function backgroundFlash(el: Element) {
  const ms = motionTime("--lf-motion-flash");
  const tint = (box: Element) =>
    playMotion(box, [{ backgroundColor: "var(--lf-hi-tint)", offset: 0 }], {
      duration: ms,
      easing: "ease",
    });
  const own = tint(el);
  if (!own) return own;
  const grounds = [...el.querySelectorAll("*")]
    .filter(
      (box) =>
        box.checkVisibility() &&
        getComputedStyle(box).backgroundColor !== "rgba(0, 0, 0, 0)",
    )
    .map(tint);
  own.finished.then(
    () => grounds.forEach((one) => one?.finish()),
    () => grounds.forEach((one) => one?.cancel()),
  );
  return own;
}

// Shared collapsed keyframe for `foldBlock` (open -> collapsed, with `opacity: 0`) and
// `unfoldBlock` (collapsed -> open, keeping full opacity so sent words never blink).
// Clip without creating a scroller, so sticky headers survive.
const COLLAPSED_BLOCK: Keyframe = {
  blockSize: "0px",
  minBlockSize: "0px",
  marginBlockStart: "0px",
  marginBlockEnd: "0px",
  paddingBlockStart: "0px",
  paddingBlockEnd: "0px",
  borderBlockStartWidth: "0px",
  borderBlockEndWidth: "0px",
  overflow: "clip",
};

// Give a block's room back from its ordinary CSS shape, over the time room takes to
// go back (`--lf-motion-fold`, styles/tokens.css). Native intrinsic-size
// interpolation supplies the starting height, and the other lengths start at their
// underlying stylesheet values. No measured box or temporary inline styles survive
// the effect. `display` keeps an already-retired slot drawn until its pixels finish;
// semantic retirement is still true from the first frame.
// Where intrinsic interpolation is missing (Firefox), `auto` would jump
// discretely half way. There the effect first holds the block at `auto`, reads that
// height and restarts from it in pixels, all before the next frame. The pixels live
// only in the effect's keyframes, so content that changes mid-fold keeps the starting
// height it was read with. Firefox cannot animate `display` either, so the slot is
// drawn by an inline `display` that the effect's end or cancellation removes, whether
// the retirement rule hides it already or only once the settlement paints; that rule
// then hides it again. A block a hidden ancestor keeps from drawing has no height to
// read, so its fold plays unseen from `auto`, as the native one does.
export function foldBlock(el: HTMLElement) {
  if (!motionPlays()) return null;
  const ms = motionTime("--lf-motion-fold", el);
  const native = CSS.supports("block-size", "calc-size(auto, size)");
  const frames = (blockSize: string) => [
    { blockSize, display: "block", overflow: "clip", opacity: 1 },
    { ...COLLAPSED_BLOCK, display: "block", opacity: 0 },
  ];
  const played = motion(el, frames(native ? "calc-size(auto, size)" : "auto"), ms);
  if (!played || native) return played;
  const drawn = getComputedStyle(el).display;
  const prior = el.style.getPropertyValue("display");
  el.style.display = drawn === "none" ? "block" : drawn;
  const release = () => el.style.setProperty("display", prior);
  played.finished.then(release, release);
  const size = parseFloat(getComputedStyle(el).blockSize);
  const effect = played.effect;
  if (size >= 0 && effect instanceof KeyframeEffect)
    effect.setKeyframes(frames(`${size}px`));
  return played;
}

// Open room for an arriving block (message or progress step in a floating surface)
// over `--lf-motion-fold`, leaving the enclosing container at natural `height: auto` so
// existing headers and turns glide without clipping. When `allocation` is given, the
// block starts from the height of the element it replaced (such as a working step) so
// the container never dips before growing; it only animates growth, letting shorter
// replacements settle directly at their natural height.
export function unfoldBlock(
  el: HTMLElement,
  allocation: { container: Element; priorSize: number } | null = null,
) {
  if (!motionPlays()) return null;
  const ms = motionTime("--lf-motion-fold", el);
  if (allocation) {
    const adjustment =
      allocation.priorSize - allocation.container.getBoundingClientRect().height;
    const natural = parseFloat(getComputedStyle(el).blockSize);
    if (!(natural > 0)) return null;
    const start = Math.max(0, natural + adjustment);
    if (natural - start < 1) return null;
    if (start >= 1)
      return motion(
        el,
        [
          { blockSize: `${start}px`, overflow: "clip" },
          { blockSize: `${natural}px`, overflow: "clip" },
        ],
        ms,
      );
    return motion(
      el,
      [COLLAPSED_BLOCK, { blockSize: `${natural}px`, overflow: "clip" }],
      ms,
    );
  }
  const native = CSS.supports("block-size", "calc-size(auto, size)");
  const target = native
    ? "calc-size(auto, size)"
    : `${parseFloat(getComputedStyle(el).blockSize)}px`;
  if (!native && !(parseFloat(target) > 0)) return null;
  return motion(el, [COLLAPSED_BLOCK, { blockSize: target, overflow: "clip" }], ms);
}

/** A `playMotion` whose owner restores its box's resting state as it ends. `onEnd` runs
 *  once the animation finishes or is cancelled. A finished one still holds its last
 *  frame then, so nothing lays the element out at rest while the state `onEnd` clears
 *  still stands. */
export function tweenMotion(
  el: Element,
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  { duration, easing }: { duration: number; easing: string },
  onEnd?: (anim: Animation) => void,
): Animation | null {
  const anim = duration > 0 ? playMotion(el, keyframes, { duration, easing }) : null;
  if (anim && onEnd) {
    const done = () => onEnd(anim);
    anim.finished.then(done, done);
  }
  return anim;
}

export interface HeightTransition {
  /** Capture the element's current rendered height (in layout px) before a change. */
  capture: (fromHeight?: number) => void;
  /** Animate `height` from the captured height to natural height using theme tokens. */
  play: (options?: { durationToken?: string; easingToken?: string }) => boolean;
  /** Cancel any in-flight height animation and leave `height: auto`. */
  cancel: () => void;
  /** Whether a height animation is currently running. */
  active: () => boolean;
  /** Target height (in layout px) while active, else null. */
  targetHeight: () => number | null;
}

// Container `height` transition for a box whose natural height is `auto`
// (panel fold/expand, More room, view switches, panel sends, and reply-row shrinks).
// Leaves `height` unset at rest (zero inline `style` writes) so typing grows and shrinks
// in one frame with no lag. Rapid interruptions read the live mid-animation height and
// retarget smoothly; reduced motion and pre-presentation skip animation via `motionPlays()`.
export function createHeightTransition(
  el: HTMLElement,
  { onTarget }: { onTarget?: (height: number | null) => void } = {},
): HeightTransition {
  let captured: number | null = null;
  let target: number | null = null;
  let current: Animation | null = null;

  const clear = () => {
    const anim = current;
    current = null;
    anim?.cancel();
    if (target !== null) {
      target = null;
      onTarget?.(null);
    }
  };

  return {
    capture(fromHeight) {
      if (fromHeight !== undefined) {
        captured = fromHeight;
        return;
      }
      if (captured !== null) return;
      const measured = elementBorderFrame(el).height;
      if (measured > 0) captured = measured;
      else if (current !== null) clear();
    },
    play({
      durationToken = "--lf-motion-box-resize",
      easingToken = "--lf-motion-ease",
    } = {}) {
      const from = captured;
      captured = null;
      if (from === null) return false;
      if (!motionPlays()) {
        clear();
        return false;
      }
      // Cancel any running height animation before measuring natural `height: auto`.
      // WAAPI writes no inline `style`, so measuring touches zero DOM attributes.
      if (current) {
        const prev = current;
        current = null;
        prev.cancel();
      }
      const to = elementBorderFrame(el).height;
      if (to <= 0 || Math.abs(to - from) < 1) {
        if (target !== null) {
          target = null;
          onTarget?.(null);
        }
        return false;
      }
      const duration = motionTime(durationToken, el);
      const easing = motionEasing(easingToken, el);
      // Lift CSS `max-height` during the animation so shrinking from a higher cap does not clamp frame 0.
      const anim = tweenMotion(
        el,
        [
          { height: `${from}px`, maxHeight: "none" },
          { height: `${to}px`, maxHeight: "none" },
        ],
        { duration, easing },
        (finished) => {
          if (current !== finished) return;
          current = null;
          target = null;
          onTarget?.(null);
        },
      );
      if (!anim) {
        if (target !== null) {
          target = null;
          onTarget?.(null);
        }
        return false;
      }
      target = to;
      onTarget?.(to);
      current = anim;
      return true;
    },
    cancel() {
      captured = null;
      clear();
    },
    active: () => current !== null,
    targetHeight: () => target,
  };
}
