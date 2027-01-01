/* The clock the marks of work in progress step on: every endless `lf-` animation, such as
   the sheen over working words, the icon's sap and Fleet's turning rings.

   A browser renders the whole page again at each refresh while any animation runs, even
   one that `steps()` holds still between moves, and Firefox does it on the page's main
   thread, where a key the user presses then waits. So each mark is paused as it starts
   and moved here, every mark of the page in one rendering, `STEP_MS` apart. The steps
   fall on the wall clock, so the pages one window shows, as Fleet's frames do, step in
   one rendering too.

   A page nobody can see takes no steps. An endless animation under any other name is
   the page's own and runs as its author wrote it. */
import { Effect, FiberHandle, Layer } from "/vendor/effect-ui.js";
import { onFrameVisibility, pageShows } from "./frame-visibility.js";

/** The maintainer chose 12 steps a second over smooth motion, which costs more. */
const STEP_MS = 1000 / 12;

export const workMarksLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    const run = yield* FiberHandle.makeRuntime<never>();
    // Each mark's start on the document's clock, in ms.
    const marks = new Map<Animation, number>();

    const steps = Effect.gen(function* () {
      while (pageShows()) {
        const now = performance.now();
        const late = (performance.timeOrigin + now) % STEP_MS;
        for (const [mark, start] of marks)
          if (mark.effect?.getComputedTiming().progress == null) marks.delete(mark);
          else mark.currentTime = Math.max(0, now - late - start);
        if (!marks.size) return;
        // A timer may fire a little early, and would then find the step it left.
        yield* Effect.sleep(Math.ceil(STEP_MS - late));
      }
    });
    const resume = () => {
      if (marks.size) run(steps, { onlyIfMissing: true });
    };
    const take = (animations: ReadonlyArray<Animation>) => {
      for (const mark of animations) {
        if (
          (marks.has(mark) && mark.playState === "paused") ||
          !(mark instanceof CSSAnimation) ||
          !mark.animationName.startsWith("lf-") ||
          mark.effect?.getTiming().iterations !== Infinity
        )
          continue;
        mark.pause();
        marks.set(mark, performance.now());
      }
      resume();
    };

    document.addEventListener(
      "animationstart",
      ({ target }) => take((target as Element).getAnimations({ subtree: true })),
      { capture: true, signal },
    );
    document.addEventListener("visibilitychange", resume, { signal });
    const unheard = onFrameVisibility(resume);
    yield* Effect.addFinalizer(() => Effect.sync(unheard));
    take(document.getAnimations());
  }),
);
