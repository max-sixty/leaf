/* Compiled from panel_motion.ts by build/typescript.mjs; edit that file. */ /* Whether the floating panel stands still, which `panelSettled`
   (tests/e2e/harness/waits.ts) polls. */
import { renderingState } from "/runtime/check-api.js";

// The panel's motions that end on the clock: a working indicator may keep animating
// while the panel has settled, and a scroll-driven animation follows the scroll rather
// than the clock.
const finite = (host         ) =>
  host
    .getAnimations({ subtree: true })
    .filter(
      (move) =>
        move.timeline === document.timeline &&
        Number.isFinite(move.effect?.getComputedTiming().endTime),
    );

/** Whether the panel stands with the view `view` open (any view where null), or with
 *  `open` false with none, its motion finished, and the rendering the change started
 *  read as settled (base/rendering.ts, `updatesSettled`). Each reading finishes the
 *  panel's motion where it runs. */
export function settled(open         , view               )          {
  const host = document.querySelector             (".lf-floating-panel");
  if (!host) throw new Error("the page has no floating panel");
  for (const move of finite(host)) move.finish();
  const shown = host.dataset.lfOpen ?? null;
  return (
    (open ? shown !== null && (!view || shown === view) : shown === null) &&
    !finite(host).length &&
    renderingState().updatesSettled
  );
}
