/* Cross-feature page geometry invalidation and native layout observers.
 *
 * This object owns the shared scroll, resize, `lf-layout`, and `document.body` size doors
 * plus the one placement frame of the anchored comment box. Feature state and paint enter as fixed
 * constructor capabilities; no feature imports the thread presenter to request a refresh.
 *
 * CSS owns the reading column, notes and wide content; JavaScript reads their
 * boxes to position annotations and shared headers without rearranging the document.
 *
 * `layoutSizes` watches `document.body`'s content-box size without deriving a posture
 * from it. A width change schedules document layout, floating chrome placement,
 * `pageShifted` and `repaint()` in the following animation frame — outside
 * `ResizeObserver` delivery so a placement changing another watched box cannot create an
 * undelivered-notification loop. A height-only content reflow calls `pageShifted` during
 * observer delivery so page paint follows targets that moved (an image or font landing
 * above them) without re-running document layout or floating chrome placement. A window
 * resize lays floating chrome out synchronously so floating boxes follow a live drag in
 * the same frame.
 *
 * `pageScrolled` runs on every scroll event, so each capability it calls writes only
 * what changed (lib/keeps.js). Target paint and the design legend stand in the planes of
 * what carries their targets (readings/target-paint-geometry.js, `paintStand`), where the browser
 * moves them with every scroll, so a scroll finds nothing to write unless it changed
 * what the paint stands over. `pageShifted` answers layout, which moves the legend's
 * targets too.
 */

import { watchScrolls } from "../dom/arrivals.js";
import { onCurrentLocation } from "../dom/focus.js";
import { typesText } from "../dom/focus-targets.js";
import { repaint } from "../dom/repaint.js";
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import { LAYOUT } from "../lib/widget-events.js";
import { scheduleDocumentLayout } from "../readings/content-layout.js";
import { bringBackSurfaceOf } from "../readings/off-flow.js";
import { geometryChanged } from "../readings/target-paint.js";
import type { Anchor } from "../../types/domain.js";
import { legendScrolled, queueLegend } from "../annotations/design.js";

export function createPageGeometry({
  refreshAim,
  shiftDrawings,
  activeActionAnchor,
  refreshBox,
  scheduleMarginCardPosition,
  syncReactLayout,
}: {
  refreshAim?: (() => unknown) | undefined;
  shiftDrawings: () => unknown;
  activeActionAnchor: () => Anchor | null;
  refreshBox: () => unknown;
  scheduleMarginCardPosition?: (() => unknown) | undefined;
  syncReactLayout: () => boolean;
}) {
  let actionFrame = 0;
  let widthFrame = 0;
  let revealFrame = 0;
  let lastHeight = 0;
  let currentFocus: Element | null = null;
  let unwatchFocus: (() => void) | null = null;
  let mounted: ReturnType<typeof watchScrolls> | null = null;

  // Floating controls live in the viewport plane; when the usable reading boundary changes
  // shape (resize, body width change, or revision swap), place them against their durable
  // anchors so they cannot overhang the shell.
  function refreshFloatingChrome() {
    if (actionFrame) {
      cancelRender(actionFrame);
      actionFrame = 0;
    }
    scheduleMarginCardPosition?.();
    if (syncReactLayout()) return;
    refreshBox();
  }

  function queueActionPlacement() {
    if (actionFrame) return;
    actionFrame = nextRender(() => {
      actionFrame = 0;
      if (!syncReactLayout()) refreshBox();
    });
  }

  // A scroll moves what stands under the pointer and which paint its cuts show; the
  // design legend stands in the planes that carry it, so it steps only its tags.
  function pageScrolled(skipActionPlacement = false) {
    refreshAim?.();
    geometryChanged();
    shiftDrawings();
    legendScrolled();
    if (!skipActionPlacement && activeActionAnchor()) queueActionPlacement();
  }

  // Layout moves what the legend names as well.
  function shiftPage(skipActionPlacement = false) {
    pageScrolled(skipActionPlacement);
    queueLegend();
  }

  const pageShifted = () => shiftPage(false);

  function refreshLayout() {
    refreshFloatingChrome();
    shiftPage(true);
  }

  let bodyContentWidth = 0;
  let bodyContentHeight = 0;
  const layoutSizes = sizeObserver((entries) => {
    for (const { contentRect } of entries) {
      const widthChanged = contentRect.width !== bodyContentWidth;
      const moved = widthChanged || contentRect.height !== bodyContentHeight;
      bodyContentWidth = contentRect.width;
      bodyContentHeight = contentRect.height;
      if (widthChanged) {
        if (!widthFrame) {
          widthFrame = nextRender(() => {
            widthFrame = 0;
            scheduleDocumentLayout();
            refreshFloatingChrome();
            shiftPage(true);
          });
        }
        repaint();
      } else if (moved) {
        shiftPage();
      }
    }
  });

  const onResize = () => {
    const shrank = globalThis.innerHeight < lastHeight;
    lastHeight = globalThis.innerHeight;
    refreshFloatingChrome();
    shiftPage(true);
    repaint();
    // When the layout viewport shrinks (for example, an on-screen keyboard under
    // `interactive-widget=resizes-content`), bring back a focused off-flow text box
    // that the smaller window or rising panel now obscures, once placement runs.
    if (!shrank) return;
    const active = currentFocus;
    if (!active || !typesText(active)) return;
    cancelRender(revealFrame);
    revealFrame = nextRender(() => {
      revealFrame = 0;
      if (currentFocus === active && active.isConnected) bringBackSurfaceOf(active);
    });
  };

  function mount() {
    if (mounted) return;
    lastHeight = globalThis.innerHeight;
    unwatchFocus = onCurrentLocation((node) => {
      currentFocus = node;
      if (revealFrame) {
        cancelRender(revealFrame);
        revealFrame = 0;
      }
    });
    // Scroll does not bubble: one door hears the root, nested page scrollers such as
    // boards and code blocks, and scrollers inside a widget's shadow stage.
    mounted = watchScrolls(() => pageScrolled());
    document.addEventListener(LAYOUT, pageShifted);
    addEventListener("resize", onResize, { passive: true });
    layoutSizes.observe(document.body);
  }

  function destroy() {
    if (!mounted) return;
    mounted();
    mounted = null;
    unwatchFocus?.();
    unwatchFocus = null;
    currentFocus = null;
    document.removeEventListener(LAYOUT, pageShifted);
    globalThis.removeEventListener("resize", onResize);
    layoutSizes.disconnect();
    if (actionFrame) cancelRender(actionFrame);
    actionFrame = 0;
    if (widthFrame) cancelRender(widthFrame);
    widthFrame = 0;
    if (revealFrame) cancelRender(revealFrame);
    revealFrame = 0;
  }

  return {
    mount,
    destroy,
    pageShifted,
    refreshLayout,
  };
}
