/* The page's readiness: the stamps written on body and the facts they stand for
   (`upgradedAtom`, `presentedAtom`), the work an owner finishes after presentation
   (`deferredArrival`), and the event that tells page scripts Leaf has drawn the page
   (`PAGE_INTERFACE`). The marks the runtime paints onto
   page-owned elements are stamped as Leaf's root draws them (readings/authored-tree.js,
   `computeDeclaredMarks`).

   The page has three readiness facts, all three written on `body` rather than on the
   root element. A reader waiting on the root sees an empty `dataset` forever, with every
   module loaded, nothing logged and nothing failed — which reads exactly like a page
   that never started, and sends the search to the server, the page key and the page's
   layer in turn:

   - `data-lf-upgraded` means widget imports, asynchronous upgrades, geometry, and
     drawings have finished.
   - `data-lf-applied` is the event coverage of the last complete semantic projection
     committed to the DOM.
   - `data-lf-presented` means the initial authoritative projection, or the deliberate
     offline authored fallback, has crossed the semantic-interaction boundary.

   Beside them, `data-lf-reading` names the `/api/state` answer the page last applied
   (`markStateApplied`): its log, data, status, versions and presence adopted, its
   document's presentation pass finished, and every data subscriber told. A drag may
   still hold a region that pass reached; the page's unfinished work
   (base/presentation.js), not this stamp, says so.

   Do not merge these stamps. A document can finish upgrading while its first state read
   is pending, or apply its first answer before its upgrade finishes. A later semantic
   publication or same-epoch renderer replacement leaves `data-lf-presented` set while
   the page has it to draw. A reader outside the page does not combine
   them itself: `pageReadiness` names the first of these facts, and of those below,
   still outstanding, and the entry script hands it to every such reader as
   `lfReadiness`, beside `arrivalsOutstanding` as `lfArrivalsOutstanding`.

   Presentation is not the end of the page's arrival. An owner may deliberately keep work
   off the presentation path, such as a widget's progressive upgrade, and that work
   still moves boxes when it lands. Where that landing would move what the reader sees,
   its owner holds the growth until it would not (records/thread/held-news.js, `heldGrowth`). `deferredArrival` is where such an owner says so,
   and the `arrived` stage of `pageReadiness` answers whether any of it is still
   outstanding. Startup waits for these arrivals before
   its final retained fragment landing, so late geometry keeps the requested place.
   A reader outside the page waits on the
   page rather than on a widget it had to know about. Without it the only thing outside
   the page that knows a deferred upgrade exists is whoever remembered to name it, which
   is a reader repeating what the page should settle.

   A widget reaches this through two routes, and each declares what it defers, so no
   widget keeps work off the presentation path without the page counting it. (Work a
   widget's view places a `Busy` for, `effect-widget.js`, holds presentation itself.)
   `afterPresentation` is the wait and the declaration together,
   for work the widget earns the right to start only once the user has the page, or work
   already running that presentation need not wait for, which its `work` callback returns:
   the page presents without it, and `arrived` waits for it, counted from the call either
   way. `whenNear` is the same for work it earns only once the reader comes near the node,
   such as a live sample's child page: the page counts the browser's first reading of the
   node, so a reader of its final boxes waits for whatever that reading starts, and a check
   that reads every document the page can show starts the rest (`startNearWork`), in each
   live sample's child too. None of them hands a package the bare `presented` wait.
   `deferredArrival` is the declaration alone, which these routes and the runtime's own
   owners make for work they have started. `afterArrival` runs the runtime's own work
   once they have all landed, for work that would otherwise run after each of many
   steps, such as presenting each document a closed tab draws
   (records/projection/data.js). */

import { Atom } from "/vendor/effect-ui.js";
import { applicationPresented } from "../state/semantic-state.js";
import { activityTransitionAt } from "../state/clock.js";
import { renderingState } from "../base/rendering.js";
import { nearObserver } from "../dom/geometry.js";
import { setRuntimeRootAttribute } from "../state/root-state.js";
import { PAGE_PAINT_ATTRIBUTE, pagePresented } from "../base/page-paint.js";
import { createStateAtom } from "../base/state-atom.js";
import type { ServedState } from "../../types/contract.js";

// Whether the page has upgraded, for a reading that follows it through `get`, as the
// page's status does (panel/page-status.js): the stamp's one writer sets both.
const upgraded = createStateAtom(false);
export const upgradedAtom = upgraded.atom;
export function markPageUpgraded() {
  setRuntimeRootAttribute(document.body, PAGE_PAINT_ATTRIBUTE.upgraded, "1");
  upgraded.set(true);
}
// Whether the page's startup failed, which a later answer from the server doesn't mend,
// so the page's status goes on saying it (panel/page-status.js).
const startupFailed = createStateAtom(false);
export const startupFailedAtom = startupFailed.atom;
export function markStartupFailed() {
  startupFailed.set(true);
}
// Whether the page has presented, for a reading that follows it through `get`, as
// comment notes do (annotations/comment-notes.js). The stamp is written here and nowhere
// else, and never taken back, so the promise it resolves answers every later waiter too.
const presentedState = createStateAtom(false);
export const presentedAtom = presentedState.atom;
const { promise: presented, resolve: resolvePresented }: PromiseWithResolvers<void> =
  Promise.withResolvers();
export function markPagePresented() {
  setRuntimeRootAttribute(document.body, PAGE_PAINT_ATTRIBUTE.presented, "1");
  presentedState.set(true);
  resolvePresented();
}

// The arrivals their owners placed after presentation and that have not landed yet.
// Registration is synchronous at the point the owner decides to defer — before
// presentation for anything a page starts with — so the page never reads as arrived in
// the window between presenting and its first deferred upgrade taking hold. A
// rejection lands the arrival like a resolution; its owner draws the failure.
const arriving = new Set<PromiseLike<unknown>>();
// The work waiting for the arrivals to land (`afterArrival`).
const landing: Array<() => unknown> = [];

/** Declare work this page finishes after presenting, and hand back its promise. */
export function deferredArrival<T extends PromiseLike<unknown>>(work: T) {
  arriving.add(work);
  // The last arrival to land starts the work waiting for it, as arrivals of their own,
  // before any waiter on the arrivals hears it land: each waiter's reaction to `work`
  // runs after this one, which `deferredArrival` attached first.
  const landed = () => {
    arriving.delete(work);
    if (!arriving.size)
      for (const step of landing.splice(0))
        deferredArrival(Promise.resolve().then(step));
  };
  work.then(landed, landed);
  return work;
}

/** Run `work` once no declared arrival is outstanding, as an arrival itself until what
 * it returns settles, so the page reads as arrived only after it. Work queued for that
 * moment starts together. */
export function afterArrival(work: () => unknown) {
  if (arriving.size) landing.push(work);
  else deferredArrival(Promise.resolve().then(work));
}

/** Wait for declared arrivals, including any they introduce while settling. */
export async function whenArrived() {
  while (arriving.size) await Promise.allSettled(arriving);
}

/** How many declared arrivals have yet to land. A reader outside the page that waits
    on `arrived` takes a fall in it as progress (render_probes.py, `HandoverProgress`). */
export const arrivalsOutstanding = () => arriving.size;

/** Run `work` once the page has presented, as an arrival the page answers for from
 * this call until what `work` returns settles; a `work` that returns a promise already
 * running declares that promise. */
export const afterPresentation = <T>(work: () => T | PromiseLike<T>): Promise<T> =>
  deferredArrival(presented.then(work));

const nearing: Set<() => void> = new Set();
// Whether a check has asked for all near work (`startNearWork`), and who hears it ask.
let allNear = false;
const askingAllNear: Set<() => void> = new Set();

/** Run `start` once, when `node` comes near the window as `nearObserver` reads it
 * (dom/geometry.js). The page counts the wait until the browser's first reading, which it
 * takes at its next rendering even in a frame off screen, has said whether `start`
 * runs, so work that reading starts is counted before the wait lands. A gesture
 * whose rendering brought the node near owns what `start`'s work later moves only
 * where `start` announces that work, in its own stack, with a `pending-task` event
 * (lib/pending-task.js; tests/shift_watch.js), as a live sample's Mount
 * does for its frame (lf-sample.js). Returns the step that stops waiting. */
export function whenNear(node: Element, start: () => void) {
  const { promise: read, resolve: land }: PromiseWithResolvers<void> =
    Promise.withResolvers();
  deferredArrival(read);
  const observer = nearObserver((entries) => {
    if (entries.some(({ isIntersecting }) => isIntersecting)) run();
    land();
  });
  const stop = () => {
    observer.disconnect();
    nearing.delete(run);
    land();
  };
  const run = () => {
    nearing.delete(run);
    observer.disconnect();
    start();
    land();
  };
  nearing.add(run);
  observer.observe(node);
  // Work a check has already asked for starts once its owner has its step.
  if (allNear) queueMicrotask(() => nearing.has(run) && run());
  return stop;
}

/** Start all work waiting for its node to near the window, and all that waits later,
 * for a check that reads every document the page can show rather than those near
 * where it opened. Each live sample's host asks its child the same
 * (host/sample.js, `nearWork`), so the check needn't know samples nest. */
export function startNearWork() {
  allNear = true;
  for (const run of [...nearing]) run();
  for (const hear of askingAllNear) hear();
}

/** Call `hear` each time a check asks for all near work, and say whether one has. */
export function onAllNear(hear: () => void) {
  askingAllNear.add(hear);
  return {
    asked: () => allNear,
    stop: () => {
      askingAllNear.delete(hear);
    },
  };
}

// The `/api/state` answer this page last applied: the reading that names it, the moment
// the server took it, and the moment its activity could next change with no file
// moving (`activityTransitionAt`), all on the server's clock, or null before the first.
// The `state` stage below compares these with the answer a reader holds.
const applied = createStateAtom<{
  reading: string;
  taken: number;
  lapses: number;
} | null>(null);

/** Record `state` as applied. Called once per answer, after its document's presentation
 *     pass and every data subscriber it told have finished. */
export function markStateApplied(state: ServedState) {
  setRuntimeRootAttribute(document.body, PAGE_PAINT_ATTRIBUTE.reading, state.reading);
  applied.set({
    reading: state.reading,
    taken: state.taken,
    lapses: activityTransitionAt(state),
  });
}

/** Whether the page has applied an answer, so its widgets hold the server's reading and
 *  data rather than their authored ones. */
export const stateAppliedAtom = Atom.make((get) => get(applied.atom) !== null);
export const stateApplied = () => applied.peek() !== null;

const stamp = (name: keyof typeof PAGE_PAINT_ATTRIBUTE) =>
  document.body.getAttribute(PAGE_PAINT_ATTRIBUTE[name]);
// In the order a page reaches them. `held` is the `/api/state` answer a reader holds
// (`{reading, taken}`), or null for a reader holding none, which skips `state`.
const READINESS: [
  string,
  (held?: { taken: number; reading: string } | null) => boolean,
][] = [
  ["upgraded", () => stamp("upgraded") === "1"],
  ["log", () => stamp("applied") !== null],
  [
    "state",
    (held) => {
      const last = applied.peek();
      return (
        !held ||
        (last !== null &&
          (last.taken >= held.taken ||
            (last.reading === held.reading && held.taken * 1000 < last.lapses)))
      );
    },
  ],
  ["presented", () => pagePresented() && applicationPresented()],
  ["arrived", () => arriving.size === 0],
  ["rendering", () => Object.values(renderingState()).every(Boolean)],
];
const READINESS_STAGES = new Set(READINESS.map(([stage]) => stage));

/** The first readiness fact this page has yet to state, or null once a reader outside
    it may read its final boxes and press its keys.

    The stages: `upgraded`; `log`, some log coverage applied; `state`, the answer the
    reader holds applied; `presented`, the initial milestone, and no unfinished work on
    the page's presentation now; `arrived`, nothing deferred past presentation still
    outstanding; `rendering`, no finite preparation or queued rendering update remains.
    A reading is a digest with no
    order, and the server may move past the answer held — a source rewritten, a claim
    aged, a neighbour started — so a page that applied an answer the server took later
    has caught up with it too. A reading names files and presence, not the activity the
    server folds from them against its clock, so an applied answer with the held
    reading has caught up only if the held one was taken before that activity could
    change; after it, the page asks again at that moment and catches up by `taken`.

    `through` names the last stage the reader needs. A test that writes behind a page
    in the middle of a gesture — a drag holding a revision back, a fold still animating
    — asks only that the page has taken the write in, which is `state`.

    Finite animation is not a stage: the render check's `pageSettled` asks that
    separately. */
export function pageReadiness(
  held: { taken: number; reading: string } | null = null,
  through: string = "rendering",
) {
  if (!READINESS_STAGES.has(through))
    throw new TypeError(`no readiness stage named ${through}`);
  for (const [stage, met] of READINESS) {
    if (!met(held)) return stage;
    if (stage === through) return null;
  }
}

// Tell page scripts and widgets that Leaf has drawn the page, after startup and after
// each in-place revision, so they can bind to the new DOM.
export const PAGE_INTERFACE = "lf-page-interface" satisfies keyof DocumentEventMap;
export function announcePageInterface() {
  document.dispatchEvent(new Event(PAGE_INTERFACE));
}
