/* The halo's breaths as the user comes back to the page. A halo breathes once as it is
   drawn and then rests (styles/components/controls.css), so a page with hours of work
   on it costs no redraws. As the page opens, or its tab or frame shows again, the halos
   breathe three times together, so a user's first look finds the work moving. Each holds
   its end, which is how `getAnimations` still lists it. The maintainer chose this over a
   halo that always moves. */
import { Effect, Layer } from "/vendor/effect-ui.js";
import { onFrameVisibility, pageShows } from "../base/frame-visibility.js";
import { registered } from "../lib/effect-helpers.js";
import { afterPresentation } from "../readings/presentation.js";

const BREATHS = 3;

const breathe = () => {
  for (const played of document.getAnimations()) {
    if (!(played instanceof CSSAnimation) || played.animationName !== "lf-halo")
      continue;
    played.effect?.updateTiming({ iterations: BREATHS });
    played.play();
  }
};

const returns = Effect.gen(function* () {
  let shown = false;
  const look = () => {
    const shows = pageShows();
    if (shows && !shown) breathe();
    shown = shows;
  };
  const signal = yield* Effect.abortSignal;
  document.addEventListener("visibilitychange", look, { signal });
  yield* registered(() => onFrameVisibility(look));
  look();
});

export const haloReturnsLayer = Layer.effectDiscard(
  Effect.promise(() => afterPresentation(() => undefined)).pipe(
    Effect.andThen(returns),
    Effect.forkScoped,
  ),
);
