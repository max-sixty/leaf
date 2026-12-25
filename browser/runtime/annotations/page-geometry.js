/* Compiled from page-geometry.ts by build/typescript.mjs; edit that file. */ /* Cross-feature page geometry invalidation and native layout observers.
 *
 * This module owns the shared scroll, resize, `lf-layout`, and `document.body` size doors,
 * and says what the page's paint and floating chrome follow: what stands in the window
 * moved, by a scroll or by layout (`pageMoved`), layout moved it (`pageLaidOut`), and the
 * room for floating chrome changed (`roomChanged`).
 *
 * CSS owns the reading column, notes and wide content; JavaScript reads their
 * boxes to position annotations and shared headers without rearranging the document.
 *
 * `layoutSizes` watches `document.body`'s content-box size without deriving a posture
 * from it. A width change schedules document layout, floating chrome placement and
 * `pageShifted` in the following animation frame, outside `ResizeObserver` delivery, so a
 * placement changing another watched box cannot create an undelivered-notification loop. A
 * height-only content reflow calls `pageShifted` during observer delivery so page paint
 * follows targets that moved (an image or font landing above them) without re-running
 * document layout or floating chrome placement. A window resize lays floating chrome out
 * synchronously so floating boxes follow a live drag in the same frame.
 *
 * `pageMoved` moves on every scroll event, so each reading that follows it writes only
 * what changed (lib/keeps.js). Target paint and the design legend stand in the planes of
 * what carries their targets (readings/target-paint-geometry.js, `paintHomes`), where the
 * browser moves them with every scroll, so a scroll finds nothing to write unless it
 * changed what the paint stands over.
 */
import { Effect, Layer } from "/vendor/effect-ui.js";
import { invalidate, invalidation } from "../base/state-atom.js";
import { watchScrolls } from "../dom/arrivals.js";
import { registered } from "../lib/effect-helpers.js";
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import { LAYOUT } from "../lib/widget-events.js";
import { scheduleDocumentLayout } from "../readings/content-layout.js";
import { geometryChanged } from "../readings/target-paint.js";
import { box } from "./composing/box.js";
import { refreshBox } from "./composing/box-acts.js";

export const pageMoved = invalidation();
export const pageLaidOut = invalidation();
/** The usable reading boundary changed shape (`refreshLayout`). */
export const roomChanged = invalidation();

// The one placement frame of the floating comment box.
let boxFrame = 0;
const pageScrolled = () => {
  invalidate(pageMoved);
  geometryChanged();
};
// The box follows a scroll and a shift in the next frame's pass.
const queueBox = () => {
  if (boxFrame || !box.peek().on) return;
  boxFrame = nextRender(() => {
    boxFrame = 0;
    refreshBox();
  });
};
const shift = () => {
  pageScrolled();
  invalidate(pageLaidOut);
};
/** Layout moved what the page's paint and floating chrome stand on. */
export const pageShifted = () => {
  shift();
  queueBox();
};
/** The usable reading boundary changed shape, by a resize, a body width change or a
 *  revision swap: floating controls live in the viewport plane, so they are placed again
 *  against their durable anchors at once, so none overhangs the shell. */
export function refreshLayout() {
  if (boxFrame) cancelRender(boxFrame);
  boxFrame = 0;
  invalidate(roomChanged);
  refreshBox();
  shift();
}

/** The doors, for as long as a live page's root stands. */
export const pageGeometryLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    // Scroll does not bubble: one door hears the root, nested page scrollers such as
    // boards and code blocks, and scrollers inside a widget's shadow stage.
    yield* registered(() =>
      watchScrolls(() => {
        pageScrolled();
        queueBox();
      }),
    );
    const signal = yield* Effect.abortSignal;
    document.addEventListener(LAYOUT, pageShifted, { signal });
    addEventListener("resize", refreshLayout, { passive: true, signal });
    // The body's content box as last seen, and the frame a width change lays the
    // document out in.
    let content = { width: 0, height: 0 };
    let widthFrame = 0;
    const layoutSizes = sizeObserver((entries) => {
      for (const { contentRect } of entries) {
        const { width, height } = contentRect;
        const was = content;
        content = { width, height };
        if (width !== was.width)
          widthFrame ||= nextRender(() => {
            widthFrame = 0;
            scheduleDocumentLayout();
            refreshLayout();
          });
        else if (height !== was.height) pageShifted();
      }
    });
    yield* registered(() => {
      layoutSizes.observe(document.body);
      return () => {
        layoutSizes.disconnect();
        cancelRender(boxFrame);
        cancelRender(widthFrame);
        boxFrame = widthFrame = 0;
      };
    });
  }),
);
