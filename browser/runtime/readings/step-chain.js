/* Compiled from step-chain.ts by build/typescript.mjs; edit that file. */ /* A reading step along the CSS scroll chain, as the wheel goes: the first box from where
   the user reads that can take it, out of a live sample to the page holding it, whose
   host takes the step its frame has spent (host/sample.ts). */
import { sendToHost } from "../base/sample-port.js";
import { finishGlides } from "../dom/arrivals.js";
import { landingBand, shownRect,                } from "../dom/geometry.js";
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { afterBrowserScroll, atScrollEnd, stepTo } from "../dom/scrolling.js";
import { intersect } from "../lib/rect.js";
import { scrollChainOf } from "./scroll-containers.js";

export const readingStep = (box         , clips           ) => {
  const shown = shownRect(box, clips);
  const band = shown && landingBand(box);
  if (!shown || !band) return null;
  const { top, bottom } = intersect(shown, band, { y: true });
  return bottom > top ? { box, shown, height: bottom - top } : null;
};
export const takesStep = (box         , amount        ) =>
  amount > 0 ? !atScrollEnd(box) : box.scrollTop > 0;
// The first box of the chain from `from` that shows and can take the step. False where
// one keeps its overscroll, stands outside an open modal, or `waits`; null where the
// chain is spent.
export function chainStep(
  from         ,
  amount        ,
  waits                            = () => false,
) {
  const clips = new Map();
  for (const box of scrollChainOf(from)) {
    if (!nativeModalAdmits(box) || waits(box)) return false;
    const step = readingStep(box, clips);
    if (step && takesStep(box, amount)) return step;
    if (getComputedStyle(box).overscrollBehaviorY !== "auto") return false;
  }
  return null;
}
// A step pressed during a glide goes on from where that lands, and one pressed during
// the browser's own scroll waits for it, so fast keys add up as slow ones do.
export function stepAlong(from         , amount        , unit                  ) {
  finishGlides();
  const step = chainStep(from, amount, (box) =>
    afterBrowserScroll(box, () => stepAlong(from, amount, unit)),
  );
  if (step)
    stepTo(
      step.box,
      step.box.scrollTop + (unit === "page" ? amount * step.height : amount),
      { glides: Number.isFinite(amount) },
    );
  else if (step === null) sendToHost({ type: "step", detail: { amount, unit } });
}
