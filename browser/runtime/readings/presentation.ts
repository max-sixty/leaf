/* The page's readiness: the stamps written on body, the work an owner finishes after
   presentation (`deferredArrival`), and the events startup dispatches to present the
   page (`PRESENTATION`, `PAGE_INTERFACE`). The words and marks the runtime paints onto
   page-owned elements live in records/declared-words.js.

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
   still hold a region that pass reached; the coordinator, not this stamp, says so.

   Do not merge these stamps. A document can finish upgrading while its first state read
   is pending, or the answer can wait unapplied while upgrades finish. A later semantic
   publication or same-epoch renderer replacement leaves `data-lf-presented` set while
   the presentation coordinator reopens. A reader outside the page does not combine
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

   A widget reaches this through three routes, and each declares what it defers, so no
   widget keeps work off the presentation path without the page counting it.
   `HoldPresentation(key, { until: "arrived" })` (effect-widget.js) holds the page's
   `arrived` stage declaratively for as long as the subscription stays active, without
   blocking presentation. `afterPresentation` is the wait and the declaration together,
   for work the widget earns the right to start only once the user has the page, or work
   already running that presentation need not wait for, which its `work` callback returns:
   the page presents without it, and `arrived` waits for it, counted from the call either
   way. `whenNear` is the same for work it earns only once the reader comes near the node,
   such as a live sample's child page: the page counts the browser's first reading of the
   node, so a reader of its final boxes waits for whatever that reading starts, and a check
   that reads every document the page can show starts the rest (`startNearWork`), in each
   live sample's child too. None of them hands a package the bare `presented` wait.
   `deferredArrival` is the declaration alone, which these routes and the runtime's own
   owners make for work they have started. `afterArrival` is the runtime's wait for all
   of them, for work each would otherwise repeat, such as presenting the stamps of the
   documents closed tabs draw (records/projection/data.js). */

import { whileConnected } from "../dom/arrivals.js";
import { applicationPresented } from "../state/semantic-state.js";
import { reportPageError } from "../transport/layer-client.js";
import { activityTransitionAt } from "../state/presence.js";
import { renderingState } from "../base/rendering.js";
import { nearObserver } from "../dom/geometry.js";
import { setRuntimeRootAttribute } from "../state/root-state.js";
import { pageControlsChanged } from "../base/page-controls.js";
import { PAGE_PAINT_ATTRIBUTE, pagePresented } from "../base/page-paint.js";
import type { ServedState } from "../../types/contract.js";

export const UPGRADE = "lf-upgraded";
export function markPageUpgraded() {
  setRuntimeRootAttribute(document.body, PAGE_PAINT_ATTRIBUTE.upgraded, "1");
  document.dispatchEvent(new Event(UPGRADE));
}
// The stamp is written here and nowhere else, and never taken back, so the promise it
// resolves answers every later waiter too.
const { promise: presented, resolve: resolvePresented }: PromiseWithResolvers<void> =
  Promise.withResolvers();
export function markPagePresented() {
  setRuntimeRootAttribute(document.body, PAGE_PAINT_ATTRIBUTE.presented, "1");
  pageControlsChanged();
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

/** Run `work` once every declared arrival has landed, as an arrival itself until what
 * it returns settles, so the page reads as arrived only after it. Work that each of
 * many arrivals would otherwise repeat runs once, after the last of them. */
export function afterArrival(work: () => unknown) {
  if (arriving.size) landing.push(work);
  else deferredArrival(Promise.resolve().then(work));
}

/** Wait for declared arrivals, including any they introduce while settling. */
export async function whenArrived() {
  while (arriving.size) await Promise.allSettled(arriving);
}

/** How many declared arrivals have yet to land. A reader outside the page that waits
    on `arrived` takes a fall in it as progress (render_checks.py, `HandoverProgress`). */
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
 * (lib/pending-task.js; tests/shift_watch.js), as `mountSample` does for a live
 * sample's frame (widget-api.js). Returns the step that stops waiting. */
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
// moving (`activityTransitionAt`), all on the server's clock. The `state` stage below
// compares these with the answer a reader holds.
let appliedState: { reading: string; taken: number; lapses: number } | null = null;
// Dispatches `applied` as the page applies its first answer. A listener that throws is
// reported through the window's `error` event, like any other, and the rest still hear.
export const firstAnswer = new window.EventTarget();

/** Record `state` as applied. Called once per answer, after its document's presentation
 *     pass and every data subscriber it told have finished. */
export function markStateApplied(state: ServedState) {
  const first = appliedState === null;
  setRuntimeRootAttribute(document.body, PAGE_PAINT_ATTRIBUTE.reading, state.reading);
  appliedState = {
    reading: state.reading,
    taken: state.taken,
    lapses: activityTransitionAt(state),
  };
  if (first) firstAnswer.dispatchEvent(new Event("applied"));
}

/** Whether the page has applied an answer, so its widgets hold the server's reading and
 *  data rather than their authored ones. */
export const stateApplied = () => appliedState !== null;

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
    (held) =>
      !held ||
      (appliedState !== null &&
        (appliedState.taken >= held.taken ||
          (appliedState.reading === held.reading &&
            held.taken * 1000 < appliedState.lapses))),
  ],
  ["presented", () => pagePresented() && applicationPresented()],
  ["arrived", () => arriving.size === 0],
  ["rendering", () => Object.values(renderingState()).every(Boolean)],
];
const READINESS_STAGES = new Set(READINESS.map(([stage]) => stage));

/** The first readiness fact this page has yet to state, or null once a reader outside
    it may read its final boxes and press its keys.

    The stages: `upgraded`; `log`, some log coverage applied; `state`, the answer the
    reader holds applied; `presented`, the initial milestone and the coordinator's
    current reading; `arrived`, nothing deferred past presentation still outstanding;
    `rendering`, no finite preparation or queued rendering update remains. A reading is a digest with no
    order, and the server may move past the answer held — a source rewritten, a claim
    aged, a neighbour started — so a page that applied an answer the server took later
    has caught up with it too. A reading names files and presence, not the activity the
    server folds from them against its clock, so an applied answer with the held
    reading has caught up only if the held one was taken before that activity could
    change; after it, the page asks again at that moment and catches up by `taken`.

    `through` names the last stage the reader needs. A test that writes behind a page
    in the middle of a gesture — a drag holding a revision back, a fold still animating
    — asks only that the page has taken the write in, which is `state`.

    Finite animation is not a stage: the render gate's `pageSettled` asks that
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

// The one initial turn in which box-derived page apparatus can read the complete
// authoritative layout before semantic interaction opens. Widget upgrade gives
// components enough geometry to build and paint from authored state, while presentation
// adds replay, restored chrome, and fragment reveal. Components keep observing later
// real layout changes through their ordinary ResizeObserver or layout signal; this event
// exists only to replace a provisional startup reading synchronously.
export const PRESENTATION = "lf-presentation";

// Interface derived from authored structure joins the same settlement boundary as the
// widget modules that compose it. Initial startup and an in-place version activation
// both pass here, so such a surface cannot appear after either page is already in
// front of the user.
export const PAGE_INTERFACE = "lf-page-interface";
// Prepare interface owners over the current DOM. This joins their reconciliation,
// separately from the semantic document's canonical presentation proof.
export async function settlePageInterface() {
  const pending: PromiseLike<unknown>[] = [];
  const present = <T extends PromiseLike<unknown>>(promise: T) => {
    if (!promise?.then)
      throw new TypeError("Page interface presentation must be a promise");
    pending.push(promise);
    return promise;
  };
  document.dispatchEvent(new CustomEvent(PAGE_INTERFACE, { detail: { present } }));
  // Owners can report and recover locally. An unhandled preparation failure is still
  // visible, but must not keep every generated control behind the upgrade boundary.
  for (const result of await Promise.allSettled(pending)) {
    if (result.status === "rejected")
      reportPageError(result.reason, "Page interface failed");
  }
}

// A page script's view of a widget, such as a playground's preview, which can reach the
// widget only once it has upgraded. The first connection waits for PAGE_INTERFACE and
// holds the page's presentation until `connect` has run; a reconnection runs it at once.
// `connect(signal)` runs on each connection, and its returned cleanup runs as the
// element leaves. A later PAGE_INTERFACE, from a revision applied in place, finds the
// view already connected.
export function whileInterfaceConnected(
  element: Element,
  connect: (signal: AbortSignal) => (() => void) | void,
) {
  let started = false;
  return whileConnected(element, (signal) => {
    let connected = false;
    let cleanup: (() => void) | void;
    const start = () => {
      if (signal.aborted || connected) return;
      started = true;
      connected = true;
      cleanup = connect(signal);
    };
    document.addEventListener(
      PAGE_INTERFACE,
      (event) => event.detail.present(Promise.resolve().then(start)),
      { signal },
    );
    if (started) start();
    return () => cleanup?.();
  });
}
