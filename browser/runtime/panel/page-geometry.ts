/* Cross-feature page geometry invalidation and native layout observers.
 *
 * This object owns the shared scroll, resize, `lf-layout`, and `document.body` size doors
 * plus the one response-bar placement frame. Feature state and paint enter as fixed
 * constructor capabilities; no feature imports the thread presenter to request a refresh.
 *
 * CSS owns the reading column, sidebars, notes and wide content; JavaScript reads their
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
import { repaint } from "../dom/repaint.js";
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import { LAYOUT } from "../lib/widget-events.js";
import { scheduleDocumentLayout } from "../readings/content-layout.js";
import { geometryChanged } from "../readings/target-paint.js";
import type { Anchor } from "../../types/domain.js";
import type { createDesignMode } from "../annotations/design.js";

type DesignMode = ReturnType<typeof createDesignMode>;

export function createPageGeometry({
  refreshAnchorHover,
  refreshAim,
  shiftDrawings,
  queueLegend,
  legendScrolled,
  activeActionAnchor,
  refreshActionBar,
  scheduleThreadPreviewPosition,
  syncReactLayout,
}: {
  refreshAnchorHover?: (() => unknown) | undefined;
  refreshAim?: (() => unknown) | undefined;
  shiftDrawings: () => unknown;
  queueLegend: DesignMode["queueLegend"];
  legendScrolled: DesignMode["legendScrolled"];
  activeActionAnchor: () => Anchor | null;
  refreshActionBar: () => unknown;
  scheduleThreadPreviewPosition?: (() => unknown) | undefined;
  syncReactLayout: () => boolean;
}) {
  let actionFrame = 0;
  let widthFrame = 0;
  let mounted: ReturnType<typeof watchScrolls> | null = null;

  // Floating controls live in the viewport plane; when the usable reading boundary changes
  // shape (resize, body width change, or revision swap), place them against their durable
  // anchors so they cannot overhang the shell.
  function refreshFloatingChrome() {
    if (actionFrame) {
      cancelRender(actionFrame);
      actionFrame = 0;
    }
    scheduleThreadPreviewPosition?.();
    if (syncReactLayout()) return;
    refreshActionBar();
  }

  function queueActionPlacement() {
    if (actionFrame) return;
    actionFrame = nextRender(() => {
      actionFrame = 0;
      if (!syncReactLayout()) refreshActionBar();
    });
  }

  // A scroll moves what stands under the pointer and which paint its cuts show; the
  // design legend stands in the planes that carry it, so it steps only its tags.
  function pageScrolled(skipActionPlacement = false) {
    refreshAnchorHover?.();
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
    refreshFloatingChrome();
    shiftPage(true);
    repaint();
  };

  function mount() {
    if (mounted) return;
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
    document.removeEventListener(LAYOUT, pageShifted);
    globalThis.removeEventListener("resize", onResize);
    layoutSizes.disconnect();
    if (actionFrame) cancelRender(actionFrame);
    actionFrame = 0;
    if (widthFrame) cancelRender(widthFrame);
    widthFrame = 0;
  }

  return {
    mount,
    destroy,
    pageShifted,
    refreshLayout,
  };
}
