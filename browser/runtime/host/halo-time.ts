/* Every halo pulses at the same moment. A CSS animation starts as its mark is drawn, and
   each step of a pulse is a frame the browser composites, so marks that started apart
   cost a frame each: twelve took Firefox three times what twelve together do. So each
   halo's time is counted from the epoch instead, which the pages in frames beside this
   one share. */
import { Effect, Layer } from "/vendor/effect-ui.js";

// Its keyframes in styles/components/controls.css.
const HALO = "lf-runtime-4f3c2a8d-halo";

const keepTime = ({ target, animationName }: AnimationEvent) => {
  if (animationName !== HALO || !(target instanceof Element)) return;
  for (const played of target.getAnimations())
    if (played instanceof CSSAnimation && played.animationName === HALO)
      played.startTime = -performance.timeOrigin;
};

export const haloTimeLayer = Layer.effectDiscard(
  Effect.map(Effect.abortSignal, (signal) =>
    document.addEventListener("animationstart", keepTime, { signal }),
  ),
);
