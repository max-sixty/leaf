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
import { coarsePointer, type pointerAt } from "../base/pointer.js";
import { LAYOUT } from "../lib/widget-events.js";
import { keepsOnOne, keepsText } from "../lib/keeps.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { elementFromPointAcross, leafSurface } from "../readings/passages.js";
import { scheduleDocumentLayout } from "../readings/content-layout.js";
import { WORKS } from "../dom/control-selectors.js";
import { closestAcross } from "../lib/shadow-tree.js";
import type { Anchor } from "../../types/domain.js";
import type { createAim } from "../annotations/composing/aim.js";
import type { createDesignMode } from "../annotations/design.js";
import type * as TargetPaint from "../readings/target-paint.js";

type DesignMode = ReturnType<typeof createDesignMode>;

export function createPageGeometry({
  refreshAnchorHover,
  aim,
  pointer,
  designMode,
  pointerModeActive,
  targetPaint,
  shiftDrawings,
  queueLegend,
  legendScrolled,
  activeActionAnchor,
  refreshActionBar,
  scheduleThreadPreviewPosition,
  syncReactLayout,
}: {
  refreshAnchorHover?: (() => unknown) | undefined;
  aim: {
    isOn: ReturnType<typeof createAim>["aimIsOn"];
    target: ReturnType<typeof createAim>["aimedTarget"];
  };
  pointer: typeof pointerAt;
  designMode: Pick<DesignMode, "active" | "target" | "inspectElement" | "name">;
  pointerModeActive: () => boolean;
  targetPaint: Pick<
    typeof TargetPaint,
    "clearAim" | "geometryChanged" | "labelAim" | "paintAim"
  >;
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

  function aimTarget() {
    if (aim.isOn()) return aim.target();
    // Design mode's box and name follow a hovering pointer. A finger does not hover: its
    // last tap is not where it stands, and a box left there follows every scroll.
    const at = pointer();
    if (designMode.active() && at.x >= 0 && !coarsePointer.matches)
      return designMode.target(document.elementFromPoint(at.x, at.y));
    return null;
  }

  // Aim paint is synchronous: the keydown that arms the page and the press that follows
  // may be one gesture, so a scheduled frame could leave the visible promise behind it.
  // The hand where an armed press takes an item stands on the element under the pointer
  // (chrome.css), as a mark's does (annotations/anchor-paint.js), so a crossing restyles what that
  // element holds rather than all `body` does; a control keeps its own cursor.
  const paintItemHand = keepsOnOne(RUNTIME_PAINT_ATTRIBUTE.overItem);
  // The crosshair of a mode that takes presses on the whole plane, Draw mode or Capture
  // area, stands there too (integration.css), on the element inside a widget's tree
  // where the pointer is over one, so a widget's control shows it, and never on Leaf's
  // own surfaces, which keep their gestures and their cursors. Capture area claims the
  // pointer's moves before the aim hears them, so it asks for this one itself.
  const paintCrosshair = keepsOnOne(RUNTIME_PAINT_ATTRIBUTE.crosshair);
  function refreshCrosshair() {
    const at = pointer();
    const under =
      pointerModeActive() && at.x >= 0 ? elementFromPointAcross(at.x, at.y) : null;
    paintCrosshair(under && !leafSurface(under) ? under : null);
  }
  function refreshAim() {
    refreshCrosshair();
    const target = aimTarget();
    const aimed = target?.element ?? null;
    const at = pointer();
    const takes = aimed && !closestAcross(elementFromPointAcross(at.x, at.y), WORKS);
    paintItemHand(takes ? document.elementFromPoint(at.x, at.y) : null);
    const shown = target && targetPaint.paintAim(target.element, target.surface);
    if (!shown) {
      targetPaint.clearAim();
      paintInspect(null);
      return;
    }
    paintInspect(designMode.active() ? target : null);
  }

  // The design name stands at the aim box's corner, in its planes (readings/target-paint.js,
  // `labelAim`).
  function paintInspect(target: ReturnType<typeof aimTarget>) {
    const inspect = designMode.inspectElement;
    inspect.classList.toggle("lf-shown", Boolean(target));
    if (!target) return;
    const name = target.anchor.part
      ? `${target.anchor.part} · ${designMode.name(target.element)}`
      : designMode.name(target.element);
    keepsText(inspect, name);
    targetPaint.labelAim(inspect);
  }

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
    refreshAim();
    targetPaint.geometryChanged();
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

  function invalidate() {
    targetPaint.geometryChanged();
  }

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
    targetPaint.clearAim();
    paintInspect(null);
    paintItemHand(null);
    paintCrosshair(null);
  }

  return {
    mount,
    destroy,
    refreshAim,
    refreshCrosshair,
    invalidate,
    pageShifted,
    refreshLayout,
  };
}
