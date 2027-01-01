/* What of the page was on the user's screen, and for how long, which the page's private
   trace keeps for good (`KEPT_TYPES`, server/records/observations.ts) once the scrolls
   it could be worked out from have expired.

   The tab records one `on_screen` row for each stretch the page was showing: how long it
   lasted (`ms`), how far into it the user last pressed, typed or scrolled
   (`last_input_ms`, null where they did none), whether the page had the focus
   (`focused`), its revision, and how long each passage was on screen (`passages`). A
   stretch ends as the page is hidden or left, as its focus or revision changes, and at
   the user's first input once it is a minute old. So a page left open while nobody
   touches it adds one row, however long it stands.

   A passage is a text block of the author's, named by the digest of its words, so one
   that a later revision moves or keeps is still one the user has had on screen, and one
   it rewrites isn't. On screen means at least half of it, or any of one taller than the
   window.

   Only a person's browser records any (transport/user-attention.js), and never a
   visitor's to a page on leaf.page. */
import { AtomRegistry, Effect, FiberHandle, Layer } from "/vendor/effect-ui.js";
import { unhandledRunner } from "../base/effect-runtime.js";
import { onFrameVisibility } from "../base/frame-visibility.js";
import { inSample } from "../base/sample-port.js";
import { onUserInput } from "../dom/user-inputs.js";
import { valueDigest } from "../lib/digest.js";
import { registered } from "../lib/effect-helpers.js";
import { pageQueryAll, pageWords, says } from "../readings/passages.js";
import { afterPresentation } from "../readings/presentation.js";
import { DocumentConfig, runtimeAtoms } from "../state/context.js";
import { TEXT_BLOCK } from "../state/kernel-facts.js";
import { InteractionLog } from "../transport/interaction-log.js";
import { ServerClient } from "../transport/server-client.js";
import { isUserViewing } from "../transport/user-attention.js";

const STRETCH_MS = 60_000;
// Less than one look at a passage, as where the user scrolls past it.
const GLANCE_MS = 250;

type Stretch = {
  readonly began: number;
  readonly focused: boolean;
  readonly revision: number | null;
  readonly spent: Map<string, number>;
  lastInput: number | null;
};

const recording = Effect.gen(function* () {
  const registry = yield* AtomRegistry.AtomRegistry;
  const server = yield* ServerClient;
  const log = yield* InteractionLog;
  const shown = new Map<Element, { words: string; since: number }>();
  let stretch: Stretch | null = null;

  const observer = new IntersectionObserver(
    (entries) => {
      const now = performance.now();
      for (const entry of entries) {
        const { target, isIntersecting, intersectionRatio, boundingClientRect } = entry;
        const taller = boundingClientRect.height > innerHeight;
        if (!(intersectionRatio >= 0.5 || (isIntersecting && taller))) take(target, now);
        else if (!shown.has(target))
          shown.set(target, { words: valueDigest(says(target)), since: now });
      }
    },
    { threshold: [0, 0.5] },
  );
  yield* Effect.addFinalizer(() => Effect.sync(() => observer.disconnect()));

  function take(block: Element, now: number) {
    const on = shown.get(block);
    if (!on) return;
    shown.delete(block);
    stretch?.spent.set(on.words, (stretch.spent.get(on.words) ?? 0) + now - on.since);
  }

  function end() {
    if (!stretch) return;
    const now = performance.now();
    const blocks = [...shown.keys()];
    for (const block of blocks) take(block, now);
    const { began, focused, revision, spent, lastInput } = stretch;
    stretch = null;
    if (now - began < GLANCE_MS) return;
    log.record("on_screen", {
      ms: Math.round(now - began),
      last_input_ms: lastInput === null ? null : Math.round(lastInput - began),
      focused,
      revision,
      passages: [...spent]
        .filter(([, ms]) => ms >= GLANCE_MS)
        .map(([words, ms]) => ({ words, ms: Math.round(ms) })),
    });
  }

  function begin() {
    if (!isUserViewing(server)) return;
    stretch = {
      began: performance.now(),
      focused: document.hasFocus(),
      revision: registry.get(runtimeAtoms.revision),
      spent: new Map(),
      lastInput: null,
    };
    // The browser says again which blocks show, and their words are read as they stand.
    observer.disconnect();
    for (const block of pageQueryAll(TEXT_BLOCK))
      if (pageWords(block)) observer.observe(block);
  }

  const turn = () => {
    end();
    begin();
  };
  // Focus moving into a frame of the page blurs the window and stays in the page, which
  // `hasFocus` says once the move is done.
  const runFocus = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
    Effect.map(unhandledRunner),
  );
  const onFocus = () =>
    runFocus(
      Effect.yieldNow.pipe(
        Effect.andThen(
          Effect.sync(() => {
            if (stretch && stretch.focused !== document.hasFocus()) turn();
          }),
        ),
      ),
    );

  const signal = yield* Effect.abortSignal;
  addEventListener("focus", onFocus, { signal });
  addEventListener("blur", onFocus, { signal });
  document.addEventListener("visibilitychange", turn, { signal });
  yield* registered(() => onFrameVisibility(turn));
  yield* registered(() => log.onLeave(end));
  yield* registered(() => registry.subscribe(runtimeAtoms.revision, turn));
  yield* registered(() =>
    onUserInput(() => {
      if (!stretch || performance.now() - stretch.began >= STRETCH_MS) turn();
      if (stretch) stretch.lastInput = performance.now();
    }),
  );
  begin();
});

export const onScreenLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* DocumentConfig;
    if (inSample || !config.liveRoot || config.delivery.release) return;
    yield* Effect.promise(() => afterPresentation(() => undefined)).pipe(
      Effect.andThen(recording),
      Effect.forkScoped,
    );
  }),
);
