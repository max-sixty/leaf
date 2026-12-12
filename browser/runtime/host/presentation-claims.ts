/* What one owner owes the page's presentation: claims on a region of it
   (base/presentation.ts), which live in the owner's scope.

   A claim holds the owner's region, the page's rendering (base/rendering.ts) or the
   page's arrival (readings/presentation.ts) while the work it stands for runs. A widget's
   seat holds its own (`SeatHost`, widget-seat.ts), and the page holds the dressing of
   code drawn outside every seat (`pageDressingLayer`). Each claim ends with its work or
   with the scope the work runs in, so nothing reads whether the owner's elements stand
   in the document.

   Ending a claim on the rendering says whether its work landed (`settle`) or was given up
   (`cancel`), which the tests' watch over moving boxes reads. Work that runs as an Effect
   says so by its exit. A claim a Subscription holds (`issued`) ends without one: the seat
   stops issuing it because its work landed, or the seat itself goes. Effect UI closes a
   component's Subscriptions before the Layer above it, in one task, so such a claim ends
   a microtask later, by when the owner's scope has closed if the seat is going. */
import { Effect, Exit, Layer } from "/vendor/effect-ui.js";
import type { PresentationTicket } from "../base/presentation.js";
import { holdRendering } from "../base/rendering.js";
import { FinishDrawing } from "../readings/code-dressing.js";
import { deferredArrival } from "../readings/presentation.js";
import { attachApplicationPresentation } from "../state/semantic-state.js";

/** What one piece of work holds while it runs. */
export type Claim = Readonly<{
  region?: true;
  rendering?: true;
  arrival?: true;
}>;
type EndClaim = (phase: "settle" | "cancel") => void;

/** Claims on region `name`, which stands from now until the scope closes, unfinished
 *  while any claim on it is held. */
export const presentationClaims = (name: string) =>
  Effect.gen(function* () {
    let standing = true;
    const region = yield* Effect.acquireRelease(
      Effect.sync(() => attachApplicationPresentation(name)),
      (region) =>
        Effect.sync(() => {
          standing = false;
          region.disconnect();
        }),
    );
    let held = 0;
    // A region stands unfinished until it presents, so one nothing claims presents as it
    // is made, and a claim made in the same task takes the place of that.
    let ticket: PresentationTicket = region.present();
    ticket.resolve();
    // Holds `claim` until the returned end.
    const hold = (claim: Claim): EndClaim => {
      const rendered = claim.rendering ? holdRendering() : null;
      const arriving = claim.arrival ? Promise.withResolvers<void>() : null;
      if (arriving) deferredArrival(arriving.promise);
      if (claim.region && held++ === 0) ticket = region.present();
      return (phase) => {
        rendered?.(phase);
        arriving?.resolve();
        if (claim.region && --held === 0) ticket.resolve();
      };
    };
    return {
      /** Runs `work` under `claim`. */
      during: <A, E, R>(claim: Claim, work: Effect.Effect<A, E, R>) =>
        Effect.acquireUseRelease(
          Effect.sync(() => hold(claim)),
          () => work,
          (end, exit) =>
            Effect.sync(() => end(Exit.hasInterrupts(exit) ? "cancel" : "settle")),
        ),
      /** Holds `claim` until interrupted, as a Subscription is once its component stops
       *  issuing it. */
      issued: (claim: Claim) =>
        Effect.acquireUseRelease(
          Effect.sync(() => hold(claim)),
          () => Effect.never,
          (end) =>
            Effect.sync(() =>
              queueMicrotask(() => end(standing ? "settle" : "cancel")),
            ),
        ),
    };
  });

export type PresentationClaims = Effect.Success<ReturnType<typeof presentationClaims>>;

/** Holds the page's presentation for the dressing of code drawn outside every seat, as a
 *  paragraph's formula or a message's code block (`FinishDrawing`). */
export const pageDressingLayer: Layer.Layer<FinishDrawing> = Layer.effect(
  FinishDrawing,
  Effect.map(
    presentationClaims("page:dressing"),
    ({ during }) =>
      (work) =>
        during({ region: true, rendering: true }, work),
  ),
);
