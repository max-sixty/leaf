/* On-demand tab capture for About this page (`page-inspection.ts`). Loaded lazily
   with About and runs before `<dialog>` opens so modal inertness does not alter
   observable regions. Exports still report their browser context. */
import { shownScheme } from "../base/color-scheme.js";
import { tabId } from "../base/ids.js";
import { coarsePointer } from "../base/pointer.js";
import { layoutWindow, seenRect, shownWindow } from "../dom/geometry.js";
import { reducedMotion } from "../dom/motion.js";
import { describeFailure } from "../lib/exception.js";
import { pageReadiness } from "../readings/presentation.js";
import { unconcealedReadingRegions } from "../readings/reading-regions.js";
import { offlineInteractive, runtime } from "../state/context.js";
import { pageIdentity } from "../state/page-identity.js";
import { tagsDeclaring } from "../state/registry.js";
import type { readViewChecks } from "/probes/view.js";

const rectangle = ({
  x,
  y,
  width,
  height,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
}) => ({ x, y, width, height });

type ViewReader = typeof readViewChecks;
let loadingReading: Promise<ViewReader> | null = null;

// Load `/probes/view.js` only when About opens; retry on the next opening if a fetch failed.
function loadReading() {
  return (loadingReading ??= import("/probes/view.js")
    .then((module) => module.readViewChecks)
    .catch((error) => {
      loadingReading = null;
      throw error;
    }));
}

function captureContext() {
  const visual = window.visualViewport;
  const { right: width, bottom: height } = layoutWindow();
  const viewport = { width, height };
  if (
    !visual ||
    viewport.width <= 0 ||
    viewport.height <= 0 ||
    visual.width <= 0 ||
    visual.height <= 0
  )
    return null;
  const shown = shownWindow();
  const clips = new Map();
  return {
    tab: tabId,
    identity: pageIdentity(),
    revision: runtime.currentRevision,
    through_seq: runtime.lastEventSeq,
    viewport,
    visual_viewport: {
      width: visual.width,
      height: visual.height,
      offset_left: visual.offsetLeft,
      offset_top: visual.offsetTop,
      scale: visual.scale,
    },
    shown_window: rectangle(shown),
    color_scheme: shownScheme(),
    reduced_motion: reducedMotion(),
    pointer: coarsePointer.matches ? "coarse" : "fine",
    scroll: { x: window.scrollX, y: window.scrollY },
    visible_regions: unconcealedReadingRegions()
      .filter(({ body }) => seenRect(body, clips) !== null)
      .map(({ id }) => id),
  };
}

export async function captureOpeningView() {
  let unavailable: string | null = null;
  let reader: ViewReader | null = null;
  if (offlineInteractive) unavailable = "Layout probes are unavailable in an export.";
  else {
    try {
      reader = await loadReading();
    } catch (error) {
      unavailable = `Layout probes unavailable: ${describeFailure(error)}`;
    }
  }
  const view = captureContext();
  if (!view)
    return { revision: null, unavailable: "The document has no allocated viewport." };
  const open = tagsDeclaring(
    (entry) => entry.content === "markup" || entry.content === "members",
  );
  return {
    ...view,
    observed_at: new Date().toISOString(),
    readiness: pageReadiness(),
    checks: reader ? { reading: reader(open) } : null,
    ...(unavailable ? { unavailable } : {}),
  };
}
