/* What of the page was on the user's screen, and for how long, which the page's private
   trace keeps for good (`KEPT_TYPES`, server/records/observations.ts) once the scrolls
   it could be worked out from have expired.

   The tab records one `on_screen` row for each stretch the page was showing: how long it
   lasted (`ms`), how far into it the user last pressed, typed or scrolled
   (`last_input_ms`, null where they did none), whether the page had the focus
   (`focused`), its revision, and how long each passage was on screen (`passages`). A
   stretch ends as the page is hidden or left, as its focus or revision changes, as a
   dialog of Leaf's comes over the page, which the user isn't reading meanwhile, and at
   the user's first input once it is a minute old. So a page left open while nobody
   touches it adds one row, however long it stands. It ends too once `MOST_PASSED`
   passages have come and gone in it, as in a long table.

   A passage is a text block of the author's, named by the digest of its words, so one
   that a later revision moves or keeps is still one the user has had on screen, and one
   it rewrites isn't. One whose words change where they stand, as a status line's do, is
   recorded in the first words it showed in the stretch and the last, so a line that
   changes every second adds no more rows than one that stands. On screen means at least
   half of it, or any of one taller than the window.

   Only a person's browser records any (transport/user-attention.js), and never a
   visitor's to a page on leaf.page. */
import { AtomRegistry, Effect, Layer, Stream } from "/vendor/effect-ui.js";
import { onFrameVisibility } from "../base/frame-visibility.js";
import { inSample } from "../base/sample-port.js";
import { inChrome } from "../base/ui-marks.js";
import { nativeLayers, watchLayerChanges } from "../dom/layer-stack.js";
import { queryAllUnder } from "../dom/shadow.js";
import { onUserInput, onWindowLeft } from "../dom/user-inputs.js";
import { upFrom } from "../lib/composed-tree.js";
import { valueDigest } from "../lib/digest.js";
import { registered } from "../lib/effect-helpers.js";
import { PageWalk, pageQueryAll, pageWords, says } from "../readings/passages.js";
import { afterPresentation } from "../readings/presentation.js";
import { closestAcross, isElement } from "../shared/shadow-tree.js";
import { DocumentConfig, runtimeAtoms } from "../state/context.js";
import { TEXT_BLOCK } from "../state/kernel-facts.js";
import { pageSourceDrawn } from "../state/page-source.js";
import { InteractionLog } from "../transport/interaction-log.js";
import { ServerClient } from "../transport/server-client.js";
import { isUserViewing } from "../transport/user-attention.js";

const STRETCH_MS = 60_000;
// Less than one look at a passage, as where the user scrolls past it.
const GLANCE_MS = 250;
// With those a full screen of a dense table still shows, a row that fits the log's limit
// for one record (transport/interaction-log.ts).
const MOST_PASSED = 200;

type Passage = { readonly words: string; readonly ms: number };
type Stretch = {
  readonly began: number;
  readonly focused: boolean;
  readonly revision: number | null;
  /** When each block now on screen came, and how long each was there before. */
  readonly since: Map<Element, number>;
  readonly spent: Map<Element, number>;
  /** What each block whose words have changed since showed first. */
  readonly first: Map<Element, Passage>;
  lastInput: number | null;
};

const recording = Effect.gen(function* () {
  const registry = yield* AtomRegistry.AtomRegistry;
  const server = yield* ServerClient;
  const log = yield* InteractionLog;
  const walk = yield* PageWalk;
  const inSight = new Set<Element>();
  // What each block that has been on screen says, read as it first comes and as it
  // changes. The digest waits for the stretch's end, as it costs several times the
  // reading.
  const words = new Map<Element, string>();
  let stretch: Stretch | null = null;
  // A dialog of the author's shows the page's own words.
  const isCovered = () =>
    inChrome(nativeLayers().findLast(({ kind }) => kind === "modal")?.root ?? null);
  let covered = isCovered();

  const come = ({ since }: Stretch, block: Element, now: number) => {
    since.set(block, now);
    if (!words.has(block)) words.set(block, says(block));
  };
  const go = ({ since, spent }: Stretch, block: Element, now: number) => {
    spent.set(block, (spent.get(block) ?? 0) + now - (since.get(block) ?? now));
    since.delete(block);
  };
  const reread = (block: Element, now: number) => {
    const was = words.get(block);
    if (was === undefined) return;
    const stands = says(block);
    if (stands === was) return;
    words.set(block, stands);
    if (!stretch) return;
    const here = stretch.since.has(block);
    if (here) go(stretch, block, now);
    const ms = stretch.spent.get(block) ?? 0;
    stretch.spent.delete(block);
    if (ms >= GLANCE_MS && !stretch.first.has(block))
      stretch.first.set(block, { words: was, ms });
    if (here) come(stretch, block, now);
  };
  const turnIfFull = () => {
    if (stretch && stretch.spent.size + stretch.first.size >= MOST_PASSED) turn();
  };

  const observer = new IntersectionObserver(
    (entries) => {
      const now = performance.now();
      for (const entry of entries) {
        const { target, isIntersecting, intersectionRatio, boundingClientRect } = entry;
        const taller = boundingClientRect.height > innerHeight;
        const seen = intersectionRatio >= 0.5 || (isIntersecting && taller);
        if (seen === inSight.has(target)) continue;
        if (seen) inSight.add(target);
        else inSight.delete(target);
        if (stretch) (seen ? come : go)(stretch, target, now);
      }
      turnIfFull();
    },
    { threshold: [0, 0.5] },
  );
  yield* Effect.addFinalizer(() => Effect.sync(() => observer.disconnect()));
  const observe = (blocks: readonly Element[]) => {
    for (const block of blocks) if (pageWords(block)) observer.observe(block);
  };

  function end() {
    if (!stretch) return;
    const ended = stretch;
    stretch = null;
    const now = performance.now();
    for (const block of inSight) go(ended, block, now);
    const { began, focused, revision, spent, first, lastInput } = ended;
    if (now - began < GLANCE_MS) return;
    log.record("on_screen", {
      ms: Math.round(now - began),
      last_input_ms: lastInput === null ? null : Math.round(lastInput - began),
      focused,
      revision,
      passages: [
        ...first.values(),
        ...[...spent].map(([block, ms]) => ({ words: words.get(block)!, ms })),
      ]
        .filter(({ ms }) => ms >= GLANCE_MS)
        .map((passage) => ({
          words: valueDigest(passage.words),
          ms: Math.round(passage.ms),
        })),
    });
    // A widget that redraws its own leaves the old ones behind.
    for (const block of words.keys()) if (!block.isConnected) words.delete(block);
  }

  function begin() {
    if (covered || !isUserViewing(server)) return;
    const now = performance.now();
    stretch = {
      began: now,
      focused: document.hasFocus(),
      revision: registry.get(runtimeAtoms.revision),
      since: new Map(),
      spent: new Map(),
      first: new Map(),
      lastInput: null,
    };
    for (const block of inSight) come(stretch, block, now);
  }

  function turn() {
    end();
    begin();
  }

  yield* registered(() =>
    watchLayerChanges(() => {
      if (covered === isCovered()) return;
      covered = !covered;
      turn();
    }),
  );
  const signal = yield* Effect.abortSignal;
  const returned = () => {
    if (stretch && !stretch.focused) turn();
  };
  addEventListener("focus", returned, { signal });
  yield* onWindowLeft(turn);
  document.addEventListener("visibilitychange", turn, { signal });
  yield* registered(() => onFrameVisibility(turn));
  yield* registered(() => log.onLeave(end));
  yield* registered(() =>
    registry.subscribe(pageSourceDrawn.atom, () => {
      end();
      // Let go of the blocks a revision removed, which the observer and `inSight` would
      // otherwise keep in memory; the observer reports again what is in sight.
      words.clear();
      inSight.clear();
      observer.disconnect();
      begin();
      observe(pageQueryAll(TEXT_BLOCK));
    }),
  );
  yield* registered(() =>
    onUserInput(({ type }) => {
      if (type === "blur") return;
      if (!stretch || performance.now() - stretch.began >= STRETCH_MS) turn();
      if (stretch) stretch.lastInput = performance.now();
    }),
  );
  // Words drawn since, as a widget draws its own, and the blocks they came into.
  yield* walk.changes.pipe(
    Stream.runForEach(({ drawn }) =>
      Effect.sync(() => {
        const into = new Set<Element>();
        for (const node of drawn) {
          if (isElement(node)) observe(queryAllUnder(node, TEXT_BLOCK));
          for (
            let block = closestAcross(node, TEXT_BLOCK);
            block && !into.has(block);
            block = closestAcross(upFrom(block), TEXT_BLOCK)
          )
            into.add(block);
        }
        observe([...into]);
        const now = performance.now();
        for (const block of into) reread(block, now);
        turnIfFull();
      }),
    ),
    Effect.forkScoped({ startImmediately: true }),
  );
  begin();
  observe(pageQueryAll(TEXT_BLOCK));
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
