/* The page's evidence that the user has seen exact agent content.

   Whether a version is unread is the server's reading of the whole log (`read_state`),
   published as each Thread's `unread`; replying, answering and resolving already count
   there. This owner adds the one kind of evidence only the page has, exposure: a
   visible body is marked read once its complete vertical extent has been shown
   without gaps in one rendered surface and one content version. A summary stands
   in the thread for the messages it folds, so the fold shown whole, its head and any
   words, reads each of them in the version it folds (transcript.js). What the body holds
   inside that extent — a wide code block, a scroller of its own, or an interactive
   widget's hidden states — is not evidence the page can observe; unread tracks
   encounter with the message's visible surface, not exhaustive inspection.
   Each observation pass batches newly completed versions into one `read` event, which
   the application sends outside the gesture queue (host/delivery.js). A refused receipt
   leaves the message unread and is retried only on a new visit. Exposure counts only
   while a person is reading the page (transport/person-reading.js). A pass runs when the
   session turns active, which is when a leaf.page visitor starts to count, and on each
   change to what the page shows of its window
   (dom/geometry.js, `watchRoom`), which includes a nonmodal surface closing: it can reveal
   a body without moving it or closing its permanent native ancestor; on each change of a
   body's size; and as a body enters the window or comes wholly into it, which a layout
   moving it without a scroll does, as a thread card's placement does when it stands the
   card at the window's foot after the scroll that opened it.

   The same rendered-body and room observations record first visible agent words in
   the best-effort interaction trace. Those diagnostics need neither focus, unread
   status nor complete exposure; they require a visible document and an actually
   painted text range. They never change semantic state or delay presentation. A
   surface fading in, as the Leaf menu and a view arriving in the panel do, moves no
   box and announces nothing, so words a pass finds hidden under a running animation
   are read again when it ends.

   Go to first unread (`g u`) runs while the page has unread messages. It and a
   thread's Next unread open the exact message `firstUnreadIn` selects, even inside a
   fold, and a message shown in part at the first part not yet shown, so each press shows
   something new. Ordinary `u` stays paired with `d` in the current reading region.

   Its Layers hold what it hears in the document's scope: `layer` the first unread's
   row, which every page offers, and `watching` the passes' watches, which a live page
   keeps. */
import { nextRender, sizeObserver } from "../../lib/frame-pass.js";
import type { PageModesService } from "../../dom/page-modes.js";
import { readAtom } from "../../base/state-atom.js";
import { layoutWindow, presented, seenRect, watchRoom } from "../../dom/geometry.js";
import { moveScrollerBy } from "../../dom/scrolling.js";
import { scrollerFor } from "../../readings/reading-regions.js";
import { intersect, hasArea } from "../../lib/rect.js";
import { InteractionLog } from "../../transport/interaction-log.js";
import { personIsReading } from "../../transport/person-reading.js";
import { ServerClient } from "../../transport/server-client.js";
import { getService } from "../../base/document-context.js";
import { reachAtom } from "../../state/semantic-state.js";
import { sameFields } from "../../base/snapshot.js";
import {
  firstUnreadIn,
  hasUnread,
  moved,
  versionKey,
} from "../../state/thread/model.js";
import {
  threadList,
  threadNamed,
  threadStateAtom,
  type ThreadCollection,
} from "./state.js";
import { renderedParent } from "../../lib/shadow-tree.js";

import {
  frameVisibility,
  onFrameVisibility,
  readSampleVisibility,
} from "../../base/frame-visibility.js";
import type { ContentVersion } from "../../../types/domain.js";
import type { ClipCache } from "../../dom/geometry.js";
import type { Box } from "../../base/box.js";
import type { OpenThread } from "./destination.js";
import { GO_TO_OPEN, type KeyScope } from "../../dom/keyboard/key-reading.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { Atom, AtomRegistry, Effect, Equal, Layer } from "/vendor/effect-ui.js";
import { registered } from "../../lib/effect-helpers.js";
import type { SampleVisibility } from "../../base/frame-visibility.js";

type Interval = [number, number];
type Feedback = {
  reply_id?: string | null;
  input_id?: string | null;
  reply_kind: string;
  presentation_kind: string;
  surface: string;
};
type BodyReading = {
  items: readonly ContentVersion[];
  feedback: Feedback | null;
};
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
  // Sticky headers and the floating panel are left out of what is seen (dom/geometry.js), so
  // a message any part of which is under one has not been shown whole, and the
  // full-width rule below withholds it.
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

// An element's box can intersect the viewport while all its words are clipped or
// below it. Measure the text itself through the one reading of what is seen.
function wordsAreVisible(body: Element, clips: ClipCache, band: Box) {
  if (!presented(body) || !body.checkVisibility({ opacityProperty: true }))
    return false;
  const text = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = text.nextNode(); node; node = text.nextNode()) {
    if (!node.textContent?.trim()) continue;
    const holder = node.parentElement;
    if (
      !holder ||
      !presented(holder) ||
      !holder.checkVisibility({ opacityProperty: true })
    )
      continue;
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) {
      const seen = seenRect(range, clips, box);
      if (seen && hasArea(intersect(seen, band))) return true;
    }
  }
  return false;
}

export function createReadTracking({
  modes,
  markRead,
  openThread,
}: {
  modes: PageModesService;
  markRead: (items: ContentVersion[]) => Promise<"accepted" | "refused" | "unreached">;
  openThread: OpenThread;
}) {
  let coverage = new WeakMap<Element, Exposure>();
  const renderedBodies = new Map<Element, BodyReading & { body: Element }>();
  const visibleReplies = new Set<string>();
  const refusedThisVisit = new Set<string>();
  const unreached = new Set<string>();
  const sizes = sizeObserver(() => scheduleScan());
  const crossings = new IntersectionObserver(() => scheduleScan(), {
    threshold: [0, 1],
  });
  let visitGeneration = 0;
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

  // A body is read only in the version it draws. The thread's reading
  // already excludes versions this tab is marking read.
  const unreadIn = (threads: ThreadCollection["threads"]) =>
    new Set(threads.flatMap(({ unread }) => unread.map(versionKey)));

  // Across threads, the oldest unread version picks the conversation.
  // Within it, open the same message as an ordinary visit.
  function longestWaiting(threads: ThreadCollection["threads"]) {
    let first = null;
    let earliest = Infinity;
    for (const thread of threads) {
      if (!hasUnread(thread)) continue;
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

  async function firstUnread(thread: string | null = null) {
    const state = readAtom(threadStateAtom);
    const target = firstUnreadIn(
      thread === null
        ? longestWaiting(state.collection.threads)
        : threadNamed(thread, state),
    );
    if (!target) return;
    const begun = [...renderedBodies.values()].flatMap(({ body, items }) => {
      const holds = items.some(({ message }) => message === target.id);
      const from = holds && presented(body) ? unseenFrom(body) : null;
      return from === null ? [] : { body, from };
    });
    const landed = await openThread(target.id, { part: "message" });
    const on = begun.find(({ body }) => landed?.contains(body));
    if (on) showFrom(on.body, on.from);
  }

  // How far down `body` the first part of it not yet shown starts, or null where none of
  // it has been, or all of it has.
  function unseenFrom(body: Element) {
    const seen = coverage.get(body);
    if (!seen) return null;
    const [start, end] = seen.intervals[0]!;
    if (start > EPSILON) return 0;
    return end < seen.height - EPSILON ? end : null;
  }

  // Scrolls the part of `body` that starts `from` pixels down it to where its box starts
  // showing it, under the line before it, which its box's foot may have cut short. A
  // landing that brought that part into sight is left as it stands.
  function showFrom(body: Element, from: number) {
    const shown = visibleInterval(body, new Map(), layoutWindow());
    if (!shown) return;
    const [top, bottom] = shown.interval;
    if (top <= from + EPSILON && bottom > from + EPSILON) return;
    const line = parseFloat(getComputedStyle(body).lineHeight);
    moveScrollerBy(scrollerFor(body), Math.max(from - line, 0) - top);
  }

  // The first unread's row, for as long as the document's root stands.
  const layer = Layer.effectDiscard(
    registered(() =>
      declareKeys(
        Atom.make((get): readonly KeyScope[] => [
          {
            scope: "page",
            stands: "page",
            title: null,
            rows: [
              {
                command: "thread.unread.first",
                title: "first unread",
                keys: [],
                through: { command: GO_TO_OPEN, binding: "u" },
                does: threadList(get).some(hasUnread) ? "runs" : "unavailable",
                travels: true,
              },
            ],
          },
        ]).pipe(Atom.withEquality(Equal.equals)),
        (row, _scope, binding) => {
          if (row.does !== "runs") return;
          sayRan(row, binding);
          modes.leaveAll();
          void firstUnread();
        },
      ),
    ),
  );

  // What a pass reads of the page's reading (`watching`).
  const readingAtom = Atom.make((get) => ({
    threads: threadList(get),
    reached: get(reachAtom).reach === "reached",
  })).pipe(Atom.withEquality(sameFields));

  function scan(sampleBand?: SampleVisibility | null) {
    if (document.visibilityState !== "visible" || sampleBand?.visible === false) return;
    const band = sampleBand ?? layoutWindow();
    const candidates = unreadIn(threadList(readAtom));
    const mayRead = readAtom(reachAtom).reach === "reached" && personIsReading();
    const clips = new Map();
    const completed = new Map<string, ContentVersion>();
    const unseenWords = [];
    for (const [node, rendered] of renderedBodies) {
      const { body, items, feedback } = rendered;
      if (!node.isConnected || !body.isConnected) {
        sizes.unobserve(body);
        crossings.unobserve(body);
        renderedBodies.delete(node);
        continue;
      }
      if (feedback) {
        const identity = feedback.reply_id ?? `input:${feedback.input_id}`;
        const key = `${identity}:${feedback.presentation_kind}:${feedback.surface}`;
        if (!visibleReplies.has(key)) {
          if (wordsAreVisible(body, clips, band)) {
            visibleReplies.add(key);
            getService(InteractionLog).record("reply_visible", feedback);
          } else unseenWords.push(body);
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
    if (unseenWords.length) passAfterFades(unseenWords);
    if (completed.size) {
      const items = [...completed.values()];
      const visit = visitGeneration;
      // Both outcomes withhold immediate retries so `settleMarkRead`'s re-render
      // cannot spin on every animation frame; `unreached` clears once the server is
      // reached again, while `refusedThisVisit` waits for a new visit.
      void markRead(items).then((outcome) => {
        if (visit !== visitGeneration) return;
        if (outcome === "refused")
          for (const item of items) refusedThisVisit.add(versionKey(item));
        else if (outcome === "unreached")
          for (const item of items) unreached.add(versionKey(item));
      });
    }
    const waiting = passWaiters;
    passWaiters = [];
    for (const then of waiting) then();
  }

  // Neither the size observer nor the room announces a fade (the header). For words a
  // pass found hidden, each animation or transition on their body, inside it, or on a
  // box the body renders inside brings one more pass when that run ends or is
  // cancelled. A replayed animation has a new `finished` promise and is awaited again.
  const awaitedRuns = new WeakSet();
  function passAfterFades(bodies: readonly Element[]) {
    for (const body of bodies) {
      const animations = body.getAnimations({ subtree: true });
      for (let at = renderedParent(body); at; at = renderedParent(at))
        animations.push(...at.getAnimations());
      for (const { finished } of animations) {
        if (awaitedRuns.has(finished)) continue;
        awaitedRuns.add(finished);
        finished.then(scheduleScan, scheduleScan);
      }
    }
  }

  // Runs `then` after the next pass over the bodies drawn, once what that pass
  // read counts as read in the threads: what still stands unread then is what the
  // page has not shown whole, as a thread's Next unread asks.
  function afterPass(then: () => void) {
    passWaiters.push(then);
    scheduleScan();
  }

  let exposureGeneration = 0;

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

  // The passes' watches, for as long as a live page's root stands.
  const watching = Layer.effectDiscard(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const server = yield* ServerClient;
      const signal = yield* Effect.abortSignal;
      const frameWatches: (() => void)[] = [];
      const unwatchAll = () => {
        for (const unwatch of frameWatches) unwatch();
        frameWatches.length = 0;
      };
      yield* Effect.addFinalizer(() => Effect.sync(unwatchAll));
      frameWatches.push(watchRoom(scheduleScan));
      addEventListener("focus", scheduleScan, { signal });
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.visibilityState !== "visible") resetExposure();
          else scheduleScan();
        },
        { signal },
      );
      addEventListener("blur", resetExposure, { signal });
      addEventListener("load", scheduleScan, { capture: true, signal });
      frameWatches.push(server.onSessionActive(scheduleScan));
      frameWatches.push(
        onFrameVisibility((visibility) => {
          if (!visibility || visibility.visible) scheduleScan();
          else resetExposure();
        }),
      );
      // A pass runs as the reading moves what one reads, the threads and their unread
      // versions or whether the server is reached. A version refused this visit and no
      // longer unread is let go, and the server coming back within reach lets a version
      // it couldn't take be sent again.
      let { reached } = registry.get(readingAtom);
      frameWatches.push(
        registry.subscribe(readingAtom, (now) => {
          const current = unreadIn(now.threads);
          for (const key of refusedThisVisit)
            if (!current.has(key)) refusedThisVisit.delete(key);
          if (now.reached && !reached) unreached.clear();
          reached = now.reached;
          scheduleScan();
        }),
      );
      // A page kept for back and forward comes back with its watches.
      addEventListener(
        "pagehide",
        (event) => {
          exposureGeneration++;
          if (event.persisted) return;
          sizes.disconnect();
          crossings.disconnect();
          unwatchAll();
        },
        { signal },
      );
    }),
  );

  function observeBody(body: Element, reading: BodyReading) {
    if (!renderedBodies.has(body)) {
      sizes.observe(body);
      crossings.observe(body);
    }
    const registration = {
      body,
      ...reading,
    };
    renderedBodies.set(body, registration);
    scheduleScan();
    return () => {
      if (renderedBodies.get(body) !== registration) return;
      sizes.unobserve(body);
      crossings.unobserve(body);
      renderedBodies.delete(body);
    };
  }

  function observeMessage(
    body: Element,
    message: {
      id: string;
      version: string;
      author: string;
      failure: string | null;
    },
  ) {
    return observeBody(body, {
      items: [{ message: message.id, version: message.version }],
      feedback:
        message.author === "agent"
          ? {
              reply_id: message.id,
              presentation_kind: "message_words",
              reply_kind: message.failure ? "failure" : "answer",
              surface: "margin",
            }
          : null,
    });
  }

  // A status line displays explicit agent words, which no message draws. Its
  // renderer supplies exact source identity, never its thread parent.
  function observeFeedback(body: Element, feedback: Feedback) {
    return observeBody(body, { items: [], feedback });
  }

  // A fold, read for the messages it folds, each in the version it folds.
  function observeSummary(body: Element, items: readonly ContentVersion[]) {
    return observeBody(body, { items, feedback: null });
  }

  return {
    layer,
    watching,
    observeMessage,
    observeFeedback,
    observeSummary,
    firstUnread,
    afterPass,
  };
}
