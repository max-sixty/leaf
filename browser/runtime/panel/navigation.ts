/* Reading movement: walks, scrolling, and aligning the current item without travel.
 * Alignment reads the browser's current selection/focus and the owning reading region;
 * it changes only vertical scroll, retaining focus, selection and browser history. */
import { userCaret, pageRange } from "../dom/native-selection.js";
import {
  Atom,
  Command,
  Effect,
  Equal,
  Html,
  Layer,
  ListNavigation,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { savedReadingSettled, type Step } from "../dom/keyboard/bindings.js";
import { GO_TO_OPEN, KeyScope, type KeyRow } from "../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { sendToHost } from "../base/sample-port.js";
import {
  SCROLL_SLACK,
  afterBrowserScroll,
  atScrollEnd,
  stepTo,
  pageScroller,
  scrollLimit,
} from "../dom/scrolling.js";
import { finishGlides } from "../dom/arrivals.js";
import {
  landingBand,
  layoutWindow,
  shownBox,
  shownRect,
  type ClipCache,
} from "../dom/geometry.js";
import { hasArea, intersect } from "../lib/rect.js";
import {
  chooseReadingRegion,
  chosenReadingRegion,
  effectiveScroller,
  readingNode,
  regionScrollBehavior,
  shownRegionBounds,
  unconcealedReadingRegions,
  userReadingRegion,
  readingRegionFor,
  type ReadingRegion,
} from "../readings/reading-regions.js";
import { scrollChainOf } from "../readings/scroll-containers.js";
import {
  currentLocationOrigin,
  stepWalk,
  heldQuestion,
  heldPagePlace,
  placeOf,
  stepFrom,
  walkCursorHolds,
  type WalkOrigin,
} from "../records/current-target.js";
import { focused } from "../dom/focus.js";
import { draftAnchor, draftsAtom } from "../records/drafts.js";
import { closeDraft, standsOnDraft } from "../records/draft-editors.js";
import type { createWritingResume } from "../records/draft-resume.js";
import { pageSelection } from "../annotations/composing/capture.js";
import { blockAt, focusInPage, inPage, layoutBox } from "../readings/passages.js";
import { readingBlock } from "../readings/reading-place.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { THREAD } from "../records/thread/selectors.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { threadName } from "../records/thread/messages.js";
import {
  NO_OPEN_THREADS,
  THREADS_OFFLINE,
  anyOpenThread,
  draftedThreads,
  threadCollectionAtom,
  threadNamed,
  threadStateAtom,
  type ThreadState,
} from "../records/thread/state.js";
import { standsOnPage } from "../records/thread/replies.js";
import { engagedAtom } from "../records/editor-sessions.js";
import { draftPlace, resolveThreadPlace } from "../records/thread/placement.js";
import {
  byRenderedOrder,
  renderedOrder,
  under,
  closestAcross,
} from "../lib/shadow-tree.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import type { StopMark, WalkPosition } from "../records/walk-position.js";
import { threadTurn } from "../records/thread/workflow.js";
import { isNews } from "../state/thread/model.js";
import type { Box } from "../base/box.js";
import type { Anchor } from "../../types/domain.js";
import type {
  createThreadDestinations,
  OpenThread,
} from "../records/thread/destination.js";

type ThreadDestinations = Pick<
  ReturnType<typeof createThreadDestinations>,
  "threadAtCurrentLocation"
> & { openPageThread: OpenThread };
type ShowDraft = ReturnType<typeof createWritingResume>["showDraft"];
type Stops = {
  keys: string[];
  state: ThreadState;
  placeOf: (key: string) => Element | null;
  drafts: Map<string, Anchor>;
  marks: readonly StopMark[];
};

const DRAFT_MARK: StopMark = Object.freeze({
  mark: "draft",
  unread: false,
  working: false,
  label: "Draft",
});

// The threads and anchored comment drafts that are stops of the thread walk, read from
// the models without resolving DOM places.
function threadStopSources(get: AtomRead) {
  const state = get(threadStateAtom);
  const listed = get(draftsAtom);
  const replies = get(engagedAtom);
  const drafted = draftedThreads(listed, state);
  const drafts = new Map<string, Anchor>();
  for (const draft of listed) {
    const anchor = draftAnchor(draft);
    if (anchor) drafts.set(draft.context, anchor);
  }
  const threads = state.collection.threads.filter((thread) =>
    standsOnPage(thread, replies, drafted),
  );
  return { state, threads, drafts };
}

/** Whether a press of the thread walk takes the user anywhere: to a stop where they are
 *  on none, else to another, since on the only stop the walk stays (`stepThread`). */
export function threadWalkLeads(get: AtomRead): boolean {
  const { state, threads, drafts } = threadStopSources(get);
  const keys = [...threads.map((thread) => thread.key), ...drafts.keys()];
  if (keys.length !== 1) return keys.length > 1;
  return !currentStop({ keys, drafts, state }, currentLocationOrigin(get), get);
}

// The walk's stops, in the page's order (records/thread/placement.js,
// `resolveThreadPlace`, `draftPlace`): each thread standing on the page (`standsOnPage`),
// by its permanent key (`thread.key`, constant across pending -> canonical server ID
// upgrades), and each comment the user began and hasn't sent, by its draft's context
// (records/drafts.js, the drafts list), placed at its passage or element, so the walk
// reaches every draft Threads lists. A reply or a rewrite is its thread's, whose stop
// opens the thread, a resolved one included. A comment whose subject this revision no
// longer shows stands after every placed stop, as a general thread does. Read from the
// models rather than from any surface that draws them, so every route into the walk steps
// through the same list. Each stop's mark (records/walk-position.js, `StopMark`) comes
// from the readings a row of Threads draws (panel/threads.ts): a
// comment's draft, else whether the thread is settled, waits on the user, or is open
// with the move the agent's or no one's, as a thread's margin marker is
// (records/thread/workflow.js, `threadTurn`); whether it is news (`isNews`); and whether
// the agent works on it now.
const threadWalkStopsAtom = Atom.make((get): Stops => {
  const places = new Map<string, Element | null>();
  const { state, threads, drafts } = threadStopSources(get);
  for (const thread of threads) places.set(thread.key, resolveThreadPlace(get, thread));
  for (const [context, anchor] of drafts)
    places.set(context, draftPlace(get, { context, anchor }));
  const placeOf = (key: string) => places.get(key) ?? null;
  const keys = byRenderedOrder([...places.keys()], placeOf);
  const marks = keys.map((key): StopMark => {
    const thread = drafts.has(key) ? null : threadNamed(key, state);
    if (!thread) return DRAFT_MARK;
    const reading = threadTurn(thread);
    const label = threadName(thread);
    return {
      mark: thread.resolved ? "settled" : reading?.turn === "user" ? "user" : "thread",
      unread: isNews(thread),
      working: reading?.turn === "agent" && reading.record.state === "running",
      ...(label ? { label } : {}),
    };
  });
  return { keys, state, placeOf, drafts, marks };
}).pipe(Atom.keepAlive);
const walkStops = (get: AtomRead = readAtom): Stops => get(threadWalkStopsAtom);

// The stop the walk stands on. A thread's is the one the origin's current location is
// in, wherever it is drawn; its target, with the thread's card beside it, is at the
// thread, not on it (records/current-target.js, `walkOrigin`). A comment's is the one whose
// box the user stands on (records/draft-editors.js, `standsOnDraft`), as the walk's arrival leaves
// them; in its editor, a walk key is a letter of the comment.
function currentStop(
  { keys, drafts, state }: Pick<Stops, "keys" | "drafts" | "state">,
  origin: WalkOrigin | null,
  get: AtomRead = readAtom,
) {
  for (const context of drafts.keys()) if (standsOnDraft(context, get)) return context;
  if (origin?.kind !== "current-location") return null;
  const key = origin.thread ? threadNamed(origin.thread, state)?.key : null;
  return key != null && keys.includes(key) ? key : null;
}

/** The open thread `t` comes to next from the thread `key`, past any comment draft or
 *  resolved thread between, or null with no other thread open. */
export function nextOpenThread(key: string) {
  const { keys, state } = walkStops();
  const open = keys.filter((stop) => {
    const thread = threadNamed(stop, state);
    return stop === key || (thread && !thread.resolved);
  });
  const next = open[ListNavigation.step(open.indexOf(key), open.length - 1, 1)];
  return next === undefined || next === key ? null : next;
}

// What a position names its list: by its stops' noun where they are all of one kind,
// "Thread 2 of 5" or "Draft 1 of 2", and by both kinds where it holds threads and
// drafts, "2 of 5 threads and drafts" (records/walk-position.js, `beginWalk`).
const listNames = ({ keys, drafts }: Stops) =>
  !drafts.size
    ? { noun: "Thread", qualifier: "" }
    : drafts.size === keys.length
      ? { noun: "Draft", qualifier: "" }
      : { noun: null, qualifier: "threads and drafts" };

// Arrive at one thread a walk chose, by its id: the one arrival both the t/T walk and
// the m/M walk (on-list-walk.js) make. It opens the thread at its destination: a
// declared widget outlet first, then the thread margin entry's card, then the floating
// panel's view of it (records/thread/destination.js).
//
// It answers whether the user arrived, once the thread stands open. `intent` is the
// press's, retained before any wait the caller made: newer input cancels the arrival,
// and the walk then says nothing about a thread the user is not at.
async function arriveAtThread(
  id: string,
  { openPageThread }: Pick<ThreadDestinations, "openPageThread">,
  intent: ReturnType<typeof retainUserIntent>,
) {
  return Boolean(await openPageThread(id, { part: "thread", intent }));
}

const THREAD_WALK_KEYS = Object.freeze(["t", "Shift+t"]);
export const NEXT_THREAD = Object.freeze({
  action: "next-thread",
  command: "thread.next",
  tone: "thread" as const,
});

// t/T walk the stops in page order, coming round from either end to the other
// (`ListNavigation.step`). A thread's stop opens the thread (`arriveAtThread`). A comment's
// opens its box beside its passage or element, holding its words, and stands the user
// on the box without putting the caret in it (records/draft-resume.js, `showDraft`), so the next `t`
// walks on and `c` puts the caret after the words, as `c` opens a thread's reply box
// from the thread (records/thread/landing.js). A walk that put the caret in the box would type
// its next `t` there.
//
// From anywhere but a stop, the walk steps by the page walks' one rule (`stepFrom`,
// records/current-target.js): a place on the page against each stop's place. A thread at the
// user's current location, or a stop whose place holds where they are, is where they
// are without being on it, so the press arrives there, unless what the window shows
// puts them at a stop ahead of it. A general thread has no place and stands after
// every placed stop. With no stop at all, the press says so, or that the threads
// couldn't be loaded (dom/keyboard/AGENTS.md, "Page grammar"). On the
// only stop, the walk stays and says `1 of 1`. A press while the last press is still
// arriving steps on from that stop (`stepWalk`, records/current-target.js).
function stepThread(
  dir: Step,
  deps: {
    destinations: ThreadDestinations;
    showDraft: ShowDraft;
  },
  targetIndex?: number,
): Promise<boolean> | undefined {
  const { destinations, showDraft } = deps;
  const stops = walkStops();
  const { keys, placeOf, drafts } = stops;
  if (!keys.length) {
    if (targetIndex === undefined)
      getService(Notifications).notice(
        readAtom(threadCollectionAtom).phase === "offline"
          ? THREADS_OFFLINE
          : NO_OPEN_THREADS,
      );
    return;
  }
  const target = targetIndex !== undefined ? keys[targetIndex] : undefined;
  if (targetIndex !== undefined && target === undefined) return;
  const { noun, qualifier } = listNames(stops);
  const position = (get: AtomRead): WalkPosition | null => {
    const now = walkStops(get);
    if (!now.keys.length) return null;
    const current = currentStop(now, currentLocationOrigin(get), get);
    if (!current && !walkCursorHolds("thread", get)) return null;
    const names = listNames(now);
    const index = current ? now.keys.indexOf(current) : -1;
    return {
      target: current,
      position: index + 1,
      total: now.keys.length,
      noun: names.noun,
      qualifier: names.qualifier,
      marks: now.marks,
      destination: (i) => now.keys[i]!,
    };
  };
  return stepWalk({
    walk: "thread",
    keys: THREAD_WALK_KEYS,
    dir,
    ...(target !== undefined ? { target } : {}),
    stops: keys,
    identity: (key) => key,
    resolveSettled: (settled) => {
      const current = currentStop(stops, settled);
      const targetId =
        !current &&
        settled.kind !== "enter" &&
        (settled.thread ??
          destinations.threadAtCurrentLocation(readAtom, settled.node));
      const targetKey = targetId ? threadNamed(targetId, stops.state)?.key : null;
      const atTarget = targetKey && keys.includes(targetKey) ? targetKey : null;
      const next = current
        ? keys[ListNavigation.step(keys.indexOf(current), keys.length - 1, dir)]
        : stepFrom(keys, settled, dir, placeOf, atTarget);
      return { current, next };
    },
    trackLeft: (key) => drafts.has(key),
    arrive: (next) =>
      drafts.has(next)
        ? showDraft(next)
        : arriveAtThread(next, destinations, retainUserIntent()),
    position: {
      noun,
      read: position,
      qualifier,
      press: NEXT_THREAD,
      jump: (index) => stepThread(1, deps, index),
    },
    onLanded: (closeLeft) => {
      // Every comment box stepped off or through goes, as the last thread's view does
      // when the walk opens another (records/thread/destination.js).
      for (const context of closeLeft) closeDraft(context);
    },
  });
}

export function placeThreadEdge(thread: Element | null, edge: ScrollLogicalPosition) {
  scrollIntoView(thread, { block: edge });
}

// j/k take small pixel steps; d/u move 60% of the visible reading page; Go-to's `g g`
// and `g G` step to an edge. j, k, d and u glide, as the browser's own paging keys do,
// so the reader's eye follows the line they were on. Go-to's jumps land at once: a
// glide there has no line to follow, and rows the browser draws on the way move the end
// it was sent to. A step pressed during a glide goes on from where that glide lands,
// and one pressed during the browser's own paging waits for it (`afterBrowserScroll`),
// so fast keys add up like slow ones. At a region's edge they follow its CSS scroll
// chain (`scrollChainOf`, `stepAlong`), stopping at the same task or modal boundary as
// native input, so a floating thread's turns, once spent, hand the step to the
// document, and a sample's to its containing page, as the wheel does. Space, Home/End
// and PageUp/Down stay the browser's own keys.
//
// They move the region the user is reading. A view the floating panel opens is that
// region when focus stands in it; a nested region keeps its own scrollport. Scrolling a
// region the user is not in reads to them as the key doing nothing, and then the
// document is somewhere else when they look back at it.
//
// The page the step measures is the visible part of the scroller's landing band.
// The document's box lends its bottom edge to the floating panel's row, and its
// scroll-padding — read exactly so by scrollToElement — is where the box already says
// how much of itself stands covered, so a reading-page step is 60% of what is left
// rather than 60% of the box, which is the answer the user wants — a step that landed
// them under the panel would be a step onto words they cannot read.
//
// Reading-page keys follow the region the user is working in (`userReadingRegion`), so
// `d` after a click in a pane scrolls that pane as PageDown does. Focus can put them in
// a panel or anchored thread beside the page. Where the user stands or last acted
// (`readingNode`) in a box that page or region CSS makes scroll, such as a checklist
// inside a pane or a region's own apparatus, the step moves that box, the presses after
// its scroll carries a focused control out of view included; otherwise the region's
// reading body takes it. The step then
// walks that box's scroll chain (`stepAlong`), where a box outside the visible band
// passes it on as a spent one does, so a floating thread scrolled off screen still
// pages its document. Neither changes which region the user is reading.
//
// With no region named the page takes the step, and a step down the page can't take goes
// to the largest region that can (`regionForStep`). A full-height workspace keeps the
// page still, or gives it only the height of a header or footer beside `main`, so on a
// fresh load the keys would otherwise run out on the page while its panes held everything
// to read. Vimium makes the same hand-off on a page whose scrolling element doesn't
// scroll, by visible area too. Of panes the same size the one with the most to scroll
// goes first, since the shorter is soon spent, and then the first in reading order, so
// the answer depends on the page rather than on which registered first.
//
// A step up chooses only where the window holds all of `main`, top and bottom
// (`mainFits`), as a workspace whose log opens at its newest entry needs: on a page that
// doesn't scroll, or one that scrolls only by a footer after `main`. Where `main` runs
// past the window, `k` at the page's top has nothing to read above it, and a log in view
// it moved would stop following its newest entry.
//
// The step names the region it chose, so a walk goes on from there, but the page stays
// ahead of it in both directions until the user acts (`chosenReadingRegion`). The page
// carries the pane, so the reader sees the text move by each step either way, and `k`
// returns the page's own scroll rather than leaving it behind a pane it can't pass. On a
// long page, a `j` at its end that moved a log leaves the next `k` to the page.
//
// Only a step the page can't take with none named chooses. Choosing ranks the regions by
// their boxes clipped to the window, which no region shows more of, and measures what a
// region shows only down to the first box smaller than the most a region has shown, so
// the regions off screen are passed over by their boxes alone.
//
// The step a press would take is a reading of its own (`readingStepAt`), so Go-to can
// show where `g g` and `g G` go before the user presses them; the press takes the step
// that reading finds.
const readingStep = (box: Element, clips: ClipCache) => {
  const shown = shownRect(box, clips);
  const band = shown && landingBand(box);
  if (!shown || !band) return null;
  const { top, bottom } = intersect(shown, band, { y: true });
  return bottom > top ? { box, shown, height: bottom - top } : null;
};
const stepStart = (region: ReadingRegion) => {
  const at = readingNode();
  if (under(at, region.host)) {
    const containing = scrollChainOf(at).next().value;
    if (under(containing, region.host) && readingStep(containing, new Map()))
      return containing;
  }
  return effectiveScroller(region);
};
const takesStep = (box: Element, amount: number) =>
  amount > 0 ? !atScrollEnd(box) : box.scrollTop > 0;
// The area of the box an element shows as (`shownBox`, the box `shownRect` clips) within
// `view`, in whole pixels as the ranking counts it, or 0 where none of it is there.
const areaWithin = (element: Element, view: Box) => {
  const within = intersect(shownBox(element), view);
  return hasArea(within)
    ? Math.round(within.right - within.left) * Math.round(within.bottom - within.top)
    : 0;
};
const regionForStep = (amount: number) => {
  let most: ReturnType<typeof userReadingRegion>;
  let mostArea = 0;
  let mostRange = 0;
  const view = layoutWindow();
  const sized = unconcealedReadingRegions()
    .map((region) => ({ region, box: areaWithin(region.body, view) }))
    .sort((a, b) => b.box - a.box);
  for (const { region, box } of sized) {
    // A region shows no more than its box within the window, so no smaller box can.
    if (!box || box < mostArea) break;
    const { host, body } = region;
    const bounds =
      takesStep(body, amount) &&
      regionScrollBehavior(region) === "bounded" &&
      inPage(host) &&
      nativeModalAdmits(body) &&
      shownRegionBounds(region);
    if (!bounds) continue;
    // In whole pixels, so equal tracks tie whatever their rounding.
    const area =
      Math.round(bounds.right - bounds.left) * Math.round(bounds.bottom - bounds.top);
    const range = scrollLimit(body);
    const ahead = most
      ? area - mostArea || range - mostRange || renderedOrder(most.host, host)
      : 1;
    if (ahead > 0) [most, mostArea, mostRange] = [region, area, range];
  }
  return most;
};
// Whether the window holds all of `main`, top and bottom, or of the page where it has
// none.
const mainFits = () => {
  const { top, bottom } = (layoutBox() ?? pageScroller).getBoundingClientRect();
  const view = layoutWindow();
  return top >= view.top - SCROLL_SLACK && bottom <= view.bottom + SCROLL_SLACK;
};
// Where a step starts, and the region it chooses on the way, if any.
const stepOrigin = (amount: number) => {
  const named = userReadingRegion();
  const chosen = chosenReadingRegion();
  if (named && named.id !== chosen?.id) return { from: stepStart(named), choose: null };
  const at = readingNode();
  const from = focusInPage(at) ? scrollChainOf(at).next().value : pageScroller;
  if (from !== pageScroller || takesStep(from, amount)) return { from, choose: null };
  const choosing = !chosen && (amount > 0 || mainFits());
  const region = chosen ?? (choosing ? regionForStep(amount) : undefined);
  return {
    from: region ? region.body : pageScroller,
    choose: region && !chosen ? region : null,
  };
};
export const stepReading = (amount: number, unit: "page" | "pixel") => {
  const { from, choose } = stepOrigin(amount);
  if (choose) chooseReadingRegion(choose);
  stepAlong(from, amount, unit);
};
// The step a press of `amount` would take now: the box it moves and what the window
// shows of that box (`shown`), or null where it would move nothing.
export const readingStepAt = (amount: number) =>
  chainStep(stepOrigin(amount).from, amount) || null;
// The step walks the chain from `from` to the first box that shows and can take it, and
// answers that box's reading step. A box that contains its overscroll, or one an open
// modal leaves outside, ends the walk with false, as does a box `waits` takes up; a
// chain spent without either answers null.
function chainStep(
  from: Element,
  amount: number,
  waits: (box: Element) => boolean = () => false,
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
// A browser scroll in flight on a box of the chain takes the step up once it lands. A
// sample's chain runs on past its document into the containing page, as the wheel's
// does, so a chain spent passes the step on, and the containing page's navigation takes
// it up from the frame; outside a sample the notice goes nowhere.
function stepAlong(from: Element, amount: number, unit: "page" | "pixel") {
  // A key has already landed the glide before it (readings/landing-scroll.js,
  // `landArrival`). A step from the menu, a sample or the wait below has not.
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

// Align at top is reached through Go-to, `g z`, and by a finger from the menu, from
// where the reader stands.
const alignTopRow: KeyRow = {
  command: "reading.align.top",
  title: "Align current item at top",
  keys: [],
  through: { command: GO_TO_OPEN, binding: "z" },
  does: "runs",
  travels: true,
  touch: { words: "Align current item at top", group: "navigate", retains: true },
};

// Travel's own page keys. A walk's letter names its category and Shift reverses it,
// so the page's walks share one compact, repeatable grammar. The thread walk needs a
// visible destination, not the complete saved inventory: local sends, and the drafts
// the document was served with, are usable destinations while the first reading is
// still loading. The walk moves the user laterally: it is the surface it reaches
// through, rather than the walk, that Escape takes off. It stands them on a thread a
// widget seats on the page, or opens the margin's thread view, or the floating
// panel's, for a thread with no seat, and that view's own step dismisses it, as a
// comment's box does.
const WALKS = [
  { command: "thread.next", key: "t", title: "Next thread or draft" },
  { command: "thread.previous", key: "Shift+t", title: "Previous thread or draft" },
  { command: "page.down", key: "d", title: "page down" },
  { command: "page.up", key: "u", title: "page up" },
  { command: "scroll.down", key: "j", title: "scroll down" },
  { command: "scroll.up", key: "k", title: "scroll up" },
] as const;

// What the page's walks offer now: the thread walk waits for the threads a step can
// reach, and the reading steps and Align run wherever the user is.
const NavigationScope = UiAtom.share(
  Atom.make((get): KeyScope => {
    const threadsReady =
      savedReadingSettled(get) || anyOpenThread(get) || get(draftsAtom).length > 0;
    return {
      scope: "page",
      stands: "page",
      title: null,
      rows: [
        ...WALKS.map(({ command, key, title }) => ({
          command,
          title,
          keys: [key],
          does:
            command.startsWith("thread.") && !threadsReady
              ? ("pending" as const)
              : ("runs" as const),
          repeat: true,
          travels: true,
        })),
        alignTopRow,
      ],
    };
  }).pipe(Atom.withEquality(Equal.equals)),
  { name: "NavigationScope", schema: KeyScope },
);

/** A press of a walk: the step the walk's owner takes for it (`createNavigation`, whose
 *  layer the application provides). */
class Walk extends Command.Service<Walk>()("leaf/Walk", {
  args: { command: Schema.String },
}) {}
const NavigationKeysMessage = UiSchema.TaggedEnum({
  Pressed: { command: Schema.String },
});
/** The page's walks, reported while the chrome draws them (document-root.js). */
export const NavigationKeys = Html.component({
  name: "NavigationKeys",
  model: Schema.Null,
  message: NavigationKeysMessage,
  reads: { scope: NavigationScope },
}).make({
  init: () => null,
  update: { Pressed: ($, { command }) => $.run(Walk.make({ command })) },
  view: (h) =>
    KeyScopeRows(h, {
      props: { scope: h.reads.scope },
      onEmit: { Pressed: ({ command }) => NavigationKeysMessage.Pressed({ command }) },
    }),
});

export function createNavigation({
  threadDestinations,
  showDraft,
}: {
  threadDestinations: ThreadDestinations;
  showDraft: ShowDraft;
}) {
  const currentItem = () => {
    // The place the floating panel holds while the user is in it is the same current location,
    // read without moving focus merely to paint whether its row is available.
    const at = heldPagePlace() ?? focused(readAtom);
    const item = heldQuestion(readAtom, at);
    if (item && under(at, item)) return item;
    const thread = closestAcross(at, THREAD);
    if (thread) return thread;
    const region = readingRegionFor(at) ?? userReadingRegion();
    const inReading = (node: Node | null | undefined) =>
      !region || under(node ?? null, region.body);
    const place = placeOf(readAtom, at);
    const focusedItem = blockAt(place) ?? place;
    if (
      focusedItem &&
      inReading(focusedItem) &&
      place !== region?.host &&
      place !== region?.body
    )
      return focusedItem;
    const selection = pageSelection();
    const start = selection && pageRange(selection).startContainer;
    if (start && inReading(start)) return blockAt(start);
    // Else the block the caret stands in, while it is in the reading region.
    const caret = userCaret()?.element;
    return (
      (inReading(caret) && blockAt(placeOf(readAtom, caret))) || readingBlock(region)
    );
  };
  // Like page scrolling, alignment stays offered at the edge of its useful range.
  // Resolve the current reading only when invoked, not on every controls repaint.
  const alignTop = () => {
    const item = currentItem();
    if (!item) return;
    scrollIntoView(item, {
      block: "start",
      sideways: false,
    });
  };
  const walk = (command: string) => {
    switch (command) {
      case "thread.next":
      case "thread.previous":
        return stepThread(command === "thread.next" ? 1 : -1, {
          destinations: threadDestinations,
          showDraft,
        });
      case "page.down":
      case "page.up":
        return stepReading(command === "page.down" ? 0.6 : -0.6, "page");
      case "scroll.down":
      case "scroll.up":
        return stepReading(command === "scroll.down" ? 60 : -60, "pixel");
      case "reading.align.top":
        return alignTop();
    }
  };
  // A sample's spent step arrives at its frame (host/sample.js). It goes on only while the
  // user is still in that frame: one that lands after they have left was not theirs to
  // finish. The child's scripts are the page author's, like the page's own, so the
  // frame's word is trusted as a page script's would be.
  // The step is heard for as long as the document's root stands.
  const hearSampleSteps = Layer.effectDiscard(
    Effect.gen(function* () {
      const signal = yield* Effect.abortSignal;
      document.addEventListener(
        "lf-sample-step",
        (event) => {
          const frame = event.composedPath()[0];
          if (frame instanceof Element && focused(readAtom) === frame)
            stepAlong(frame, event.detail.amount, event.detail.unit);
        },
        { signal },
      );
    }),
  );

  // The m/M walk's way onto one thread it names by id: the t/T walk's own arrival,
  // whatever list the thread is in.
  const arriveAtThreadById = (
    id: string,
    message: string | null = null,
  ): Promise<boolean> =>
    message
      ? threadDestinations
          .openPageThread(message, { part: "message", intent: retainUserIntent() })
          .then(Boolean)
      : arriveAtThread(id, threadDestinations, retainUserIntent());

  return {
    arriveAtThread: arriveAtThreadById,
    // The walks' Command, which the application provides, and a sample's spent steps.
    layer: Layer.merge(
      hearSampleSteps,
      Walk.toLayer(({ command }) => Effect.sync(() => walk(command))),
    ),
  };
}
