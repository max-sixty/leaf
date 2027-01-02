/* The page's evidence that the user has seen exact agent content.

   Whether a version is unread is the server's reading of the whole log (`read_state`),
   published as each Thread's `unread`; replying, answering and resolving already count
   there. This owner adds the one kind of evidence only the page has, exposure: a
   visible body is marked read once its complete vertical extent has been shown
   without gaps in one rendered surface and one content version. A summary stands
   in the thread for the messages it folds, so the fold shown whole, its head and any
   words, reads each of them in the version it folds (transcript.js). What the body
   holds inside that extent — a wide code block, a scroller of its own, or an
   interactive widget's hidden states — is not evidence the page can observe; unread
   tracks encounter with the message's visible surface, not exhaustive inspection. Each
   observation pass batches newly completed versions into one `read` event, which Leaf
   sends outside the gesture queue (delivery.js). A refused receipt leaves the message
   unread and is retried only on a new visit. Exposure counts only while a person is
   reading the page (transport/user-attention.js). A pass runs when the session turns
   active, which is when a leaf.page visitor starts to count, and on each change to what
   the page shows of its window (dom/geometry.js, `watchRoom`), which includes a
   nonmodal surface closing: it can reveal a body without moving it or closing its
   permanent native ancestor; on each change of a body's size; and as a body enters the
   window or comes wholly into it, which a layout moving it without a scroll does, as a
   thread card's placement does when it stands the card at the window's foot after the
   scroll that opened it.

   The same rendered-body and room observations record first visible agent words in
   the best-effort interaction trace. Those diagnostics need neither focus, unread
   status nor complete exposure; they require a visible document and some of the body
   in sight, a surface fading in counting from its first frame. They never change
   semantic state or delay presentation.

   Go to first unread (`g u`) runs while the page has unread messages. It and a
   thread's Next unread open the exact message `firstUnreadIn` selects, even inside a
   fold, and a message shown in part at the first part not yet shown, so each press
   shows something new. Ordinary `u` stays paired with `d` in the current reading
   region.

   Views reach this owner through records/thread/read.js. */
import { Atom, AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import type { Box } from "../base/box.js";
import {
  frameVisibility,
  onFrameVisibility,
  readSampleVisibility,
  type SampleVisibility,
} from "../base/frame-visibility.js";
import { sameFields } from "../base/snapshot.js";
import type { AtomRead } from "../base/state-atom.js";
import {
  layoutWindow,
  presented,
  seenRect,
  watchRoom,
  type ClipCache,
} from "../dom/geometry.js";
import { PageModes } from "../dom/page-modes.js";
import { moveScrollerBy } from "../dom/scrolling.js";
import { registered } from "../lib/effect-helpers.js";
import { nextRender, sizeObserver } from "../lib/frame-pass.js";
import { hasArea } from "../lib/rect.js";
import { intersect } from "../shared/rect.js";
import { isNews } from "../shared/thread-readings.js";
import { scrollerFor } from "../readings/reading-regions.js";
import {
  OpenFirstUnread,
  ReadTracking,
  type BodyReading,
} from "../records/thread/read.js";
import {
  threadList,
  threadNamed,
  threadStateAtom,
  type ThreadCollection,
} from "../records/thread/state.js";
import { DocumentConfig } from "../state/context.js";
import { applicationState, reachAtom } from "../state/semantic-state.js";
import { firstUnreadIn, hasUnread, moved, versionKey } from "../state/thread/model.js";
import { InteractionLog } from "../transport/interaction-log.js";
import { isUserFocused } from "../transport/user-attention.js";
import { ServerClient } from "../transport/server-client.js";
import type { ContentVersion } from "../../types/domain.js";
import { Delivery } from "./delivery.js";
import { AnchorTravel } from "../records/app-services.js";

type Interval = [number, number];
type Exposure = {
  key: string;
  width: number;
  height: number;
  contentHeight: number;
  intervals: Interval[];
};
const EPSILON = 1;

function mergeIntervals(intervals: Interval[]) {
  const ordered = intervals.sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [];
  for (const [start, end] of ordered) {
    const prior = merged.at(-1);
    if (prior && start <= prior[1] + EPSILON) prior[1] = Math.max(prior[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

function visibleInterval(
  body: Element,
  clips: ClipCache,
  band: Box,
): { interval: Interval; height: number; width: number; contentHeight: number } | null {
  if (!presented(body)) return null;
  const box = body.getBoundingClientRect();
  // Sticky headers and the floating panel are left out of what is seen
  // (dom/geometry.js), so a message any part of which is under one has not been shown
  // whole, and the full-width rule below withholds it.
  const clipped = seenRect(body, clips);
  if (!clipped || box.width <= 0 || box.height <= 0) return null;
  const shown = intersect(clipped, band);
  if (shown.bottom <= shown.top) return null;
  if (shown.left > box.left + EPSILON || shown.right < box.right - EPSILON) return null;
  return {
    interval: [
      Math.max(0, shown.top - box.top),
      Math.min(box.height, shown.bottom - box.top),
    ],
    height: box.height,
    width: box.width,
    contentHeight: body.scrollHeight,
  };
}

// A body is read only in the version it draws. The thread's reading
// already excludes versions this tab is marking read. Read again only as the threads
// change, so a pass reads it whatever the number of threads.
const unreadAtom = Atom.make(
  (get) => new Set(threadList(get).flatMap(({ unread }) => unread.map(versionKey))),
).pipe(Atom.keepAlive);

// Across threads, the oldest unread version picks the conversation, among those that are
// news while there are any. Within it, open the same message as an ordinary visit.
function longestWaiting(threads: ThreadCollection["threads"]) {
  let first = null;
  let earliest = Infinity;
  const waits = threads.some(isNews) ? isNews : hasUnread;
  for (const thread of threads) {
    if (!waits(thread)) continue;
    for (const message of thread.msgs) {
      if (!message.unread) continue;
      const seq = moved(message).seq ?? Infinity;
      if (seq < earliest) {
        earliest = seq;
        first = thread;
      }
    }
  }
  return first;
}

// What a pass reads of the page's reading.
const readingAtom = Atom.make((get) => ({
  threads: threadList(get),
  reached: get(reachAtom).reach === "reached",
})).pipe(Atom.withEquality(sameFields));

const tracking = Effect.gen(function* () {
  const registry = yield* AtomRegistry.AtomRegistry;
  const get: AtomRead = (atom) => registry.get(atom);
  const delivery = yield* Delivery;
  const interactions = yield* InteractionLog;
  const server = yield* ServerClient;
  const { openPageThread } = yield* AnchorTravel;

  let coverage = new WeakMap<Element, Exposure>();
  const bodies = new Map<Element, BodyReading>();
  const visibleReplies = new Set<string>();
  const refusedThisVisit = new Set<string>();
  const unreached = new Set<string>();
  const sizes = sizeObserver(() => scheduleScan());
  const crossings = new IntersectionObserver(() => scheduleScan(), {
    threshold: [0, 1],
  });
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      sizes.disconnect();
      crossings.disconnect();
    }),
  );
  let visitGeneration = 0;
  let exposureGeneration = 0;
  let scheduled = false;
  // What waits for the next pass over the bodies drawn (`afterPass`).
  let passWaiters: (() => void)[] = [];

  function resetExposure() {
    visitGeneration++;
    exposureGeneration++;
    coverage = new WeakMap();
    refusedThisVisit.clear();
    unreached.clear();
  }

  async function firstUnread(thread: string | null) {
    const state = get(threadStateAtom);
    const target = firstUnreadIn(
      thread === null
        ? longestWaiting(state.collection.threads)
        : threadNamed(thread, state),
    );
    if (!target) return;
    const begun = [...bodies].flatMap(([body, { items }]) => {
      const holds = items.some(({ message }) => message === target.id);
      const from = holds && presented(body) ? unseenFrom(body) : null;
      return from === null ? [] : { body, from };
    });
    const landed = await openPageThread(target.id, { part: "message" });
    const on = begun.find(({ body }) => landed?.contains(body));
    if (on) showFrom(on.body, on.from);
  }

  // How far down `body` the first part of it not yet shown starts, or null where none
  // of it has been, or all of it has.
  function unseenFrom(body: Element) {
    const seen = coverage.get(body);
    if (!seen) return null;
    const [start, end] = seen.intervals[0]!;
    if (start > EPSILON) return 0;
    return end < seen.height - EPSILON ? end : null;
  }

  // Scrolls the part of `body` that starts `from` pixels down it to where its box
  // starts showing it, under the line before it, which its box's foot may have cut
  // short. A landing that brought that part into sight is left as it stands.
  function showFrom(body: Element, from: number) {
    const shown = visibleInterval(body, new Map(), layoutWindow());
    if (!shown) return;
    const [top, bottom] = shown.interval;
    if (top <= from + EPSILON && bottom > from + EPSILON) return;
    const line = parseFloat(getComputedStyle(body).lineHeight);
    moveScrollerBy(scrollerFor(body), Math.max(from - line, 0) - top);
  }

  // The page draws the versions read as it sends them, and they stand read or unread
  // again by whatever the answer says.
  async function markRead(items: ContentVersion[]) {
    const visit = visitGeneration;
    applicationState.markRead(items);
    const outcome = await delivery
      .deliverBookkeeping({ kind: "read", messages: items })
      .catch((error: unknown) => {
        reportError(error);
        return "unreached" as const;
      })
      .finally(() => applicationState.settleMarkRead(items));
    // Both outcomes withhold immediate retries so `settleMarkRead`'s re-render
    // cannot spin on every animation frame; `unreached` clears once the server is
    // reached again, while `refusedThisVisit` waits for a new visit. A fault in the
    // send is reported and withholds them as `unreached` does.
    if (visit !== visitGeneration || outcome === "accepted") return;
    const withheld = outcome === "refused" ? refusedThisVisit : unreached;
    for (const item of items) withheld.add(versionKey(item));
  }

  function scan(sampleBand?: SampleVisibility | null) {
    if (document.visibilityState !== "visible" || sampleBand?.visible === false) return;
    const band = sampleBand ?? layoutWindow();
    const candidates = get(unreadAtom);
    const mayRead = get(reachAtom).reach === "reached" && isUserFocused(server);
    const clips = new Map();
    const completed = new Map<string, ContentVersion>();
    for (const [body, { items, feedback }] of bodies) {
      if (feedback) {
        const identity = feedback.reply_id ?? `input:${feedback.input_id}`;
        const key = `${identity}:${feedback.presentation_kind}:${feedback.surface}`;
        const seen =
          !visibleReplies.has(key) && presented(body) ? seenRect(body, clips) : null;
        if (seen && hasArea(intersect(seen, band))) {
          visibleReplies.add(key);
          interactions.record("reply_visible", feedback);
        }
      }
      const owed = mayRead
        ? items.filter((item) => {
            const key = versionKey(item);
            return (
              candidates.has(key) &&
              !completed.has(key) &&
              !refusedThisVisit.has(key) &&
              !unreached.has(key)
            );
          })
        : [];
      if (!owed.length) continue;
      const key = owed.map(versionKey).join("\u0001");
      const visible = visibleInterval(body, clips, band);
      if (!visible) continue;
      let tracked = coverage.get(body);
      if (
        !tracked ||
        tracked.key !== key ||
        tracked.width !== visible.width ||
        tracked.height !== visible.height ||
        tracked.contentHeight !== visible.contentHeight
      ) {
        tracked = {
          key,
          width: visible.width,
          height: visible.height,
          contentHeight: visible.contentHeight,
          intervals: [],
        };
        coverage.set(body, tracked);
      }
      tracked.intervals = mergeIntervals([...tracked.intervals, visible.interval]);
      if (
        tracked.intervals.length === 1 &&
        tracked.intervals.every(
          ([start, end]) => start <= EPSILON && end >= visible.height - EPSILON,
        )
      ) {
        for (const item of owed) completed.set(versionKey(item), item);
      }
    }
    if (completed.size) void markRead([...completed.values()]);
    const waiting = passWaiters;
    passWaiters = [];
    for (const then of waiting) then();
  }

  function afterPass(then: () => void) {
    passWaiters.push(then);
    scheduleScan();
  }

  function scheduleScan() {
    exposureGeneration++;
    if (scheduled) return;
    scheduled = true;
    nextRender(() => {
      scheduled = false;
      // The containing page owns a sample's clips and chrome. Ask it when this scan
      // runs; a rectangle from an earlier threshold crossing cannot acknowledge words.
      const asked = readSampleVisibility();
      if (!asked) {
        // Any other frame reads words only while it shows.
        if (frameVisibility()?.visible !== false) scan();
        return;
      }
      const generation = exposureGeneration;
      void asked.then((reading) => {
        if (generation === exposureGeneration) scan(reading);
      }, reportError);
    });
  }

  function observe(body: Element, reading: BodyReading) {
    if (!bodies.has(body)) {
      sizes.observe(body);
      crossings.observe(body);
    }
    bodies.set(body, reading);
    scheduleScan();
    return () => {
      sizes.unobserve(body);
      crossings.unobserve(body);
      bodies.delete(body);
    };
  }

  const config = yield* DocumentConfig;
  if (!config.offlineInteractive) {
    const signal = yield* Effect.abortSignal;
    addEventListener("focus", scheduleScan, { signal });
    addEventListener("blur", resetExposure, { signal });
    addEventListener("load", scheduleScan, { capture: true, signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState !== "visible") resetExposure();
        else scheduleScan();
      },
      { signal },
    );
    yield* registered(() => watchRoom(scheduleScan));
    yield* registered(() => server.onSessionActive(scheduleScan));
    yield* registered(() =>
      onFrameVisibility((visibility) => {
        if (!visibility || visibility.visible) scheduleScan();
        else resetExposure();
      }),
    );
    // A pass runs as the reading moves what one reads, the threads and their unread
    // versions or whether the server is reached. A version refused this visit and no
    // longer unread is let go, and the server coming back within reach lets a version
    // it couldn't take be sent again.
    let { reached } = get(readingAtom);
    yield* registered(() =>
      registry.subscribe(readingAtom, (now) => {
        const current = get(unreadAtom);
        for (const key of refusedThisVisit)
          if (!current.has(key)) refusedThisVisit.delete(key);
        if (now.reached && !reached) unreached.clear();
        reached = now.reached;
        scheduleScan();
      }),
    );
  }
  return { observe, afterPass, firstUnread };
});

export const readTrackingLayer = Layer.unwrap(
  Effect.gen(function* () {
    const modes = yield* PageModes;
    const { firstUnread, ...service } = yield* tracking;
    return Layer.merge(
      Layer.succeed(ReadTracking, service),
      OpenFirstUnread.toLayer(({ thread }) =>
        Effect.sync(() => {
          if (thread === null) modes.leaveAll();
          void firstUnread(thread);
        }),
      ),
    );
  }),
);
