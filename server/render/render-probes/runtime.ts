import {
  ThreadActions,
  declarationFor,
  exceptionText,
  getService,
  readAtom,
  scrolling,
} from "/runtime/check-api.js";
import { readThreads } from "/runtime/leaf.js";
import { at } from "./locate.js";
import { openRoots } from "./open-roots.js";

// Work the page holds back until the reader nears its node, such as each live
// sample's page, started at once (`start_near_work`).
export { startNearWork } from "/runtime/check-api.js";

// The runtime has started once its chrome, the floating panel, is in the page.
export const runtimeStarted = (): boolean =>
  document.querySelector(".lf-floating-panel") !== null;
export const upgraded = (): boolean => document.body.dataset.lfUpgraded === "1";

// Finite animations delay final geometry reads. Infinite ambient animation, such as the
// status indicator, does not. `finiteMotion` is the render check's shared reading of that
// boundary. A component that animates forever must not appear in it; a state transition
// that can still change boxes must. One on an element the page doesn't render changes
// no box, and Firefox never starts it: a color transition the scheme starts on a
// control inside a closed `<details>` stays pending until the details open. A
// scroll-driven animation, such as the contents map's lens or a margin card's message
// heads, moves only while something scrolls, which `scrolling` reads, and a paused one
// isn't running, so neither is in it. Only an animation on a document timeline runs
// on the clock: Firefox 159 gave a message head's view-timeline animation a finite end,
// where Chromium gives a percentage.
const running = (): Animation[] =>
  openRoots(document)
    .flatMap((root) => root.getAnimations())
    .filter(
      ({ playState, timeline }) =>
        playState === "running" && timeline instanceof DocumentTimeline,
    );
const ends = ({ effect }: Animation): boolean =>
  Number.isFinite(effect?.getComputedTiming().endTime);
const finiteMotion = (): Animation[] =>
  running()
    .filter(ends)
    .filter(({ effect }) => {
      const target = effect instanceof KeyframeEffect ? effect.target : null;
      return target?.checkVisibility() !== false;
    });

export const moving = (): string[] =>
  finiteMotion().map((animation) => {
    const effect = animation.effect;
    const target = effect instanceof KeyframeEffect ? effect.target : null;
    const name = animation instanceof CSSAnimation ? animation.animationName : "";
    return name ? `${at(target)} ${name}` : at(target);
  });

// A resize can set the page moving where a load at that size would not: a value the
// new width's rules change eases from the value the old width set. A load's reading
// waits its motion out (`pageSettled`); the gate's sweep finishes what a resize started
// instead, which ends on the same page, and says how many it finished.
export function finishMoving(): number {
  const motion = finiteMotion();
  for (const animation of motion) animation.finish();
  return motion.length + holdEndless();
}

// Hold each animation that never ends where it starts, and say how many it held. Read as
// it runs, a spinner's turned corner or a pulse's largest size would be reported as where
// the page stands, at whichever widths the reading met it. An SVG's own animation is
// stopped where it is, since its timeline can also carry motion that ends.
export function holdEndless(): number {
  const endless = running().filter((animation) => !ends(animation));
  for (const animation of endless) {
    animation.pause();
    animation.currentTime = 0;
  }
  for (const root of openRoots(document))
    for (const svg of root.querySelectorAll("svg"))
      if (!svg.animationsPaused() && svg.querySelector('[repeatCount="indefinite"]'))
        svg.pauseAnimations();
  return endless.length;
}

export function finishAtTop(): boolean {
  const finished = finishMoving();
  const scrolled = Boolean(window.scrollY || window.scrollX);
  if (scrolled) window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  return Boolean(finished || scrolled);
}

// Whether the motion `finiteMotion` reads has ended within each element a selector
// names, shadow trees included; a selector naming nothing reads as at rest. A test reads
// one surface's geometry once that surface rests, while motion elsewhere runs on.
export const restingIn = (...selectors: string[]): boolean => {
  const roots = selectors.flatMap((selector) => document.querySelector(selector) ?? []);
  return !finiteMotion().some((animation) => {
    const effect = animation.effect;
    let node: Node | null = effect instanceof KeyframeEffect ? effect.target : null;
    while (node && !roots.some((root) => root === node))
      node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null);
    return node !== null;
  });
};

// Whether a widget says it is still drawing: `aria-busy` on `<tag>`, which Leaf sets
// while the widget loads or its view places a busy `Tell`.
const widgetBusy = (): boolean =>
  openRoots(document)
    .flatMap((root) => [...root.querySelectorAll('[aria-busy="true"]')])
    .some((element) => declarationFor(element));

// The page is settled once nothing is moving and no widget is still drawing: no finite
// animation, no scroll in flight, such as a landing's glide, which is no animation and
// moves every box it scrolls, and no widget `aria-busy`.
export const pageSettled = (): boolean =>
  moving().length === 0 && !scrolling() && !widgetBusy();

// Every post this tab has made to /api/event has ended, the page's error reports
// among them, and no gesture's attempt waits to be sent behind one that has
// (`runtime/transport/traffic.js`). A page that has posted nothing paints no ledger.
export function sendsAcked(): boolean {
  const traffic = document.documentElement.dataset.lfTraffic;
  if (traffic === undefined) return true;
  const { sends, acked, pending } = JSON.parse(traffic);
  return sends === acked && pending.length === 0;
}

// The threads whose messages carry authored markup, whose widgets render only where the
// thread is drawn: in its margin card, or in the floating panel's thread view where
// nothing on the page shows it. The gate opens each in turn to read them.
export const threadsHoldingMarkup = (): string[] =>
  readThreads(readAtom)
    .threads.filter((thread) =>
      thread.msgs.some((message) => message.body.kind === "authored"),
    )
    .map((thread) => thread.id);

// Open one thread where a reader would find it, without moving focus or the page.
// A probe is synchronous, so the opening's answer is kept for `threadOpening` to read:
// null while it runs, then whether it drew the thread, or the error it threw.
interface OpeningAnswer {
  shown: boolean;
  error?: string;
}

let opening: { key: string; answer: OpeningAnswer | null } | null = null;

export function openThreadToCheck(key: string): void {
  const current: { key: string; answer: OpeningAnswer | null } = { key, answer: null };
  opening = current;
  getService(ThreadActions)
    .threadActions.open(key, { focus: false, travel: false })
    .then(
      (destination: unknown) => (current.answer = { shown: Boolean(destination) }),
      (error: unknown) =>
        (current.answer = { shown: false, error: exceptionText(error) }),
    );
}

export const threadOpening = (key: string): OpeningAnswer | null =>
  opening?.key === key ? opening.answer : null;
