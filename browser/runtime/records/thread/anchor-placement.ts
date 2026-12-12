/* Current document targets for conversations and mechanical composition.

   Each read resolves durable anchors and pointed rows before selected presentation:
   initial admission and the final cohort move share this directory. Surface admission,
   inventory, current location and travel consume it;
   decoration consumes its resolved targets and never supplies their existence. These
   nodes and records are mechanical readings, outside the application snapshot.

   An anchor on an element an agent sent in a message, which the page itself doesn't
   hold, stands in that message, and its placement names it (`message`). While no reader
   draws the message, that is all it has (`resolvedInMessage`); while the floating panel
   draws it in its view of the message's thread, it keeps the element's reading too, so
   the element is marked there. `placedAt` tracks changes to resolved placements for
   views that read them while drawing; a source replacement can change a quote's
   status without changing its thread. A comment the user saved and hasn't sent is
   placed here as a thread is, and read by its draft's context (`savedAt`), so the
   margin entry it stands in moves when a thread's would.

   Placement is the one record of where each passage stands, and no read of it is older
   than the page: every read settles first (`settle`), draining the changes the page's
   walk holds unreported (readings/passages.js, `drainReading`), so a read in the task
   that made a change reads after it.
   What a quote's resolution reads, and how a change to each reaches settle:
   - the page's reading, its words, the edges and fences between them, the order its
     trees are read in, and each word's block: the page's index of quotes (readings/passages.js,
     `trackQuotes`) keeps every copy of each quote the threads name, placed or not, and
     the words a resolution read beside a copy to tell copies apart, and compares the
     reading it last read with the page's now, however many changes came between,
     searching only where they differ, so placement places again only the threads whose
     quotes it says changed (`quotesChanged`): words moved, a copy gone, a second copy
     anywhere, or lost words put back. Registry vocabulary and settled slots change the
     reading through the same door;
   - the text nodes a change wrote or took out, whose live ranges the DOM moved and
     which may have moved into or out of a section at the same place in the reading:
     the index counts them changed wherever they stand;
   - the section an anchor names, found by its id among the page's elements and declared
     shadow trees, and which section holds each copy: the walk reports the ids that
     came or went and the elements whose own id changed, and placement places again the
     threads naming those ids and those standing under those elements;
   - the thread's messages and the drafts' anchors: application state, which a
     presentation reads (`read`);
   - for a quote in a datum, the datum's source, identity and revision attributes and
     whether its widget reported a draw, and for a passage across data its words as
     well, since the index keeps a quote's copies within one piece of the reading and
     such a passage stands across several: those reach placement only through the
     presentation that follows a widget's draw;
   - for an agent's quote found in a widget's data (readings/anchor-resolution.js,
     `quoteInData`), which datums its section holds and whether a closed box hides
     each: a datum drawn or replaced reaches placement as above, and a box opened or
     closed doesn't at all, so the thread keeps the copy it was found at until the
     next presentation after the page's words change.
   A change that wrote or took out the text a placed passage stands in, or put in or
   took out an element whose id an anchor's section names, is settled after its script
   as well, since no reader draws the page's marks: the browser paints their live
   ranges, which the DOM moved, and a block the page drew anew wears none of what its
   old copy wore. Those who draw from placement hear which threads it placed again
   (`hearPlaced`), after the script that moved them, and read where each now stands
   (`placedAt`), so they read no change to the page themselves. A change elsewhere, as a
   counter a widget redraws each frame, places no thread again, and reads the page again
   only once something asks. */
import { anchoringIsReady, resolveAnchor } from "../../readings/anchor-resolution.js";
import {
  resolvedInMessage,
  sameSegments,
  targetElement,
} from "../../readings/resolved-target.js";
import { Effect, Layer, Scheduler, Stream } from "/vendor/effect-ui.js";
import {
  drainReading,
  PageWalk,
  quotesChanged,
  trackQuotes,
  type WordsChange,
} from "../../readings/passages.js";
import { rangeOf, segmentBounds } from "../../readings/passage-geometry.js";
import { under } from "../../lib/shadow-tree.js";
import { afterScript } from "../../base/rendering.js";
import { placePoints } from "../../readings/pointed-place.js";
import { threadKey, threadNames } from "../../state/thread/model.js";
import { messageHolding } from "./selectors.js";
import {
  invalidate,
  invalidation,
  type AtomRead,
  type Invalidation,
} from "../../base/state-atom.js";
import { inChrome } from "../../base/ui-marks.js";
import { syncScheduler } from "../../base/effect-runtime.js";

import type { threadList } from "./state.js";
import type { CompleteUnion } from "../../../types/contract.js";
import type { Anchor, DraftDrawing } from "../../../types/domain.js";
import type { Segment } from "../../readings/passages.js";

/** Where anchor placement puts a thread, a saved draft or the comment being composed, as
 * the readers it serves read it. */
export type Thread = ReturnType<typeof threadList>[number];
export type ResolvedTarget = CompleteUnion<
  import("../../readings/resolved-target.js").ResolvedTarget & { message?: string }
>;
export type Placement = ResolvedTarget & {
  messageTarget: ReturnType<typeof messageHolding>;
  point: Element | null;
  pointRow: string | null;
  pointWords: string | null;
};
export type PendingPlacement = ReturnType<typeof resolveAnchor>;
export type ThreadDraft = {
  open: boolean;
  anchor: Anchor | null;
  about: string | null;
  drawing: DraftDrawing | null;
};
export type PlacementReading = {
  readings: { thread: Thread; placement: Placement }[];
  draft: ThreadDraft & { resolved: PendingPlacement };
  action: PendingPlacement;
};
export type ThreadPlacements = {
  placedAt: (get: AtomRead, id: string | null | undefined) => Placement | undefined;
  savedAt: (get: AtomRead, context: string) => Placement | undefined;
  pendingAt: (get: AtomRead) => PendingPlacement;
};

const samePlacement = (
  a: Partial<Placement> | undefined,
  b: Partial<Placement> | undefined,
) =>
  a?.kind === b?.kind &&
  (a?.kind !== "passage" ||
    b?.kind !== "passage" ||
    (a.ranges === b.ranges && sameSegments(a.segments ?? [], b.segments ?? []))) &&
  a?.status === b?.status &&
  a?.exact === b?.exact &&
  a?.datumElement === b?.datumElement &&
  a?.element === b?.element &&
  a?.place === b?.place &&
  a?.surface === b?.surface &&
  a?.label === b?.label &&
  a?.message === b?.message &&
  a?.point === b?.point &&
  a?.pointRow === b?.pointRow &&
  a?.pointWords === b?.pointWords &&
  a?.messageTarget?.element === b?.messageTarget?.element;

// The message of these threads that keeps the element an anchor names, if any. An anchor
// captured detached names no passage the user selected, so finding its element's message
// identifies nothing and it stays detached.
function heldIn(anchor: Anchor, threads: readonly Thread[]) {
  const held =
    anchor.section && !anchor.detached ? messageHolding(anchor.section) : null;
  return held &&
    threads.some((thread) => thread.msgs.some(({ id }) => id === held.message))
    ? held
    : null;
}

// A range over each of a passage's segments, which the anchor paint paints: the last
// reading's own where they still stand where this reading resolved the passage, so a
// reading that moves nothing keeps the ranges the anchor paint painted and indexed. A
// node of a segment taken out of the page, even to stand elsewhere, collapses every
// range over it to the parent it left (the DOM's removal steps), so a passage whose
// element moved, as into another section, takes new ranges and is placed again, which
// its readers hear (`samePlacement`).
function liveRanges(
  was: ResolvedTarget | null | undefined,
  segments: readonly Segment[],
) {
  const ranges = was?.kind === "passage" ? was.ranges : undefined;
  const stand =
    ranges?.length === segments.length &&
    ranges.every((range, at) => {
      const segment = segments[at];
      if (segment === undefined) return false;
      const [startNode, startOffset, endNode, endOffset] = segmentBounds(segment);
      return (
        range.startContainer === startNode &&
        range.startOffset === startOffset &&
        range.endContainer === endNode &&
        range.endOffset === endOffset
      );
    });
  return stand ? ranges : segments.map((segment) => rangeOf([segment]));
}

// The key the draft's anchor is kept under beside the threads', which no thread's id is.
const DRAFT = "\u0000draft";
// The key a saved comment draft's placement is kept under beside the threads', its
// context after this prefix, which no thread's id starts with.
const SAVED = "\u0000saved:";
export type Placed = { threads: readonly string[]; pending: boolean };

export function createAnchorPlacement() {
  const placed = new Map<string, Placement>();
  // Moved as a thread or a saved draft is placed again, and as the pending composer's
  // anchor is, once those who hear are told (`tell`), so a reading that follows either
  // through `get` reads placement again (base/state-atom.js, "Invalidations").
  const moved = invalidation();
  const pendingMoved = invalidation();
  let pendingPlaced: ReturnType<typeof resolveAnchor> = null;
  let pendingAnchor: Anchor | null = null;
  let names = new Map<string, Thread>();
  // The threads the last reading placed: all of them, by id, by each quote their anchors
  // name and by each section, the draft's anchor among them (`DRAFT`); for each text
  // node a placed passage's segment stands in, its threads; whether the page's words or
  // ids changed since placement last read them (`stale`), and which ids and which
  // elements' own ids; the threads placed again whose hearers are still to hear it; and
  // those who hear which threads were.
  let threads: readonly Thread[] = [];
  let byId = new Map<string, Thread>();
  let savedAnchors = new Map<string, Anchor>();
  let byQuote = new Map<string, Set<string>>();
  let bySection = new Map<string, Set<string>>();
  const inNode = new Map<Node, Set<string>>();
  let stale = false;
  // The version of the page's index of quotes placement last read changes up to.
  let seen = 0;
  const renamedIds = new Set<string>();
  const renamedElements = new Set<Element>();
  const unheard = new Set<string>();
  const hearers: Set<(placed: Placed) => void> = new Set();
  const note = (
    id: string,
    placement: ResolvedTarget | null | undefined,
    on: boolean,
  ) => {
    if (placement?.kind !== "passage") return;
    for (const { node } of placement.segments) {
      const ids = inNode.get(node) ?? new Set();
      if (on) ids.add(id);
      else ids.delete(id);
      if (ids.size) inNode.set(node, ids);
      else inNode.delete(node);
    }
  };
  const file = (map: Map<string, Set<string>>, key: string, id: string) =>
    map.set(key, (map.get(key) ?? new Set()).add(id));
  // Any change to the page's words may have moved a quote's words, put a second copy of
  // them anywhere, or put back words a quote lost, and a change to the page's ids may
  // have moved a section, so placement is stale until it settles, which every read of
  // it does first (`placedAt`, `pendingAt`, the hit test, a presentation). Changes then
  // cost one comparison of the readings however many come first, as a counter redrawn
  // each frame does. A change to what a placed thread's marks stand on is settled after
  // its script too (above). Placement hears each change the walk tells (`layer`), and a
  // change its own settle drains in the task that made it at once (`settle`), which the
  // walk tells again after; hearing one twice places again only the threads in its
  // renamed sections.
  function hear({ written, ids, renamed }: WordsChange) {
    if (bySection.size) for (const id of ids) renamedIds.add(id);
    if (inNode.size) for (const element of renamed) renamedElements.add(element);
    stale ||= byQuote.size > 0 || bySection.size > 0;
    if (
      [...written].some((node) => inNode.has(node)) ||
      [...ids].some((id) => bySection.has(id))
    )
      afterScript(settle);
  }

  // A thread's or a saved draft's placement, as its anchor resolves now: in the message
  // holding the element it names where the page doesn't hold it, and over its passage
  // the ranges `was` had where they still stand; a pointed row (`placePoints`) is a
  // presentation's to give.
  function place(
    anchor: Anchor,
    was: Placement | undefined,
    keepsPoint: boolean = false,
  ): Placement | undefined {
    const found = resolveAnchor(anchor);
    const held = found && !inChrome(found.place) ? null : heldIn(anchor, threads);
    const resolved = !held
      ? found
      : found
        ? Object.assign(found, { message: held.message })
        : resolvedInMessage(held);
    if (!resolved) return undefined;
    if (resolved.kind === "passage")
      resolved.ranges = liveRanges(was, resolved.segments);
    return Object.assign(resolved, {
      messageTarget: held,
      point: (keepsPoint && was?.point) || null,
      pointRow: (keepsPoint && was?.pointRow) || null,
      pointWords: (keepsPoint && was?.pointWords) || null,
    });
  }

  // The draft's anchor as it resolves now, a passage over the ranges `was` had where
  // they still stand, as a thread's is (`place`), so the anchor paint marks the draft's
  // words from ranges a reading that moves nothing keeps, as it marks a thread's.
  function placePending(was: ReturnType<typeof resolveAnchor>) {
    const resolved = pendingAnchor ? resolveAnchor(pendingAnchor) : null;
    if (resolved?.kind === "passage")
      resolved.ranges = liveRanges(was, resolved.segments);
    return resolved;
  }

  // Every placement as the page stands now. The presentation making it follows what the
  // page's words are read from, the settlements and the document presented, so it places
  // again as either moves (records/thread/presentation.js).
  function read({
    threads: all,
    draft,
    actionAnchor,
    saved,
  }: {
    threads: readonly Thread[];
    draft: ThreadDraft;
    actionAnchor: Anchor | null;
    saved: readonly { context: string; anchor: Anchor }[];
  }): PlacementReading | null {
    if (!anchoringIsReady()) return null;
    drainReading();
    const before = new Map(placed);
    placed.clear();
    // Names for the threads this read placed, so `placedAt` answers from the same
    // reading as `placed` until the next read, not from a later publication.
    names = threadNames(all);
    threads = all;
    byId = new Map(all.map((thread) => [thread.id, thread]));
    savedAnchors = new Map(
      saved.map(({ context, anchor }) => [SAVED + context, anchor]),
    );
    byQuote = new Map();
    bySection = new Map();
    pendingAnchor = draft.open ? draft.anchor : null;
    for (const [id, anchor] of [
      ...all.map((thread) => [thread.id, thread.anchor] as const),
      [DRAFT, pendingAnchor] as const,
      ...savedAnchors,
    ]) {
      if (anchor?.quote) file(byQuote, anchor.quote, id);
      if (anchor?.section) file(bySection, anchor.section, id);
    }
    trackQuotes(byQuote.keys());
    inNode.clear();
    const readings = [];
    const pointable = [];
    for (const thread of all) {
      if (!thread.anchor) continue;
      const placement = place(thread.anchor, before.get(thread.id));
      if (!placement) continue;
      const target = targetElement(placement) ?? placement.place;
      placed.set(thread.id, placement);
      note(thread.id, placement, true);
      readings.push({ thread, placement });
      if (!thread.resolved && !thread.anchor.visual && target)
        pointable.push({ id: thread.id, key: threadKey(thread), target, placement });
    }
    const pointed = placePoints(pointable, new Set(all.map(threadKey)));
    for (const { placement, key } of pointable) {
      const point = pointed.get(key);
      if (point)
        Object.assign(placement, {
          point: point.element,
          pointRow: point.row,
          pointWords: point.words,
        });
    }
    // A saved draft is placed as a thread is, so a picture drawing its part again, or
    // anything else that moves a thread, moves the draft's entry too.
    for (const [id, anchor] of savedAnchors) {
      const placement = place(anchor, before.get(id));
      if (!placement) continue;
      placed.set(id, placement);
      note(id, placement, true);
    }
    const resolvedDraft = placePending(pendingPlaced);
    const pendingChanged = !samePlacement(
      pendingPlaced ?? undefined,
      resolvedDraft ?? undefined,
    );
    pendingPlaced = resolvedDraft;
    note(DRAFT, resolvedDraft, true);
    const active = draft.open ? null : actionAnchor;
    const action = active && !active.quote ? resolveAnchor(active) : null;
    // This reading placed every anchor, those changes touched before it included.
    seen = quotesChanged(seen).version;
    renamedIds.clear();
    renamedElements.clear();
    stale = false;
    const placedChanged =
      before.size !== placed.size ||
      [...placed].some(([id, placement]) => !samePlacement(before.get(id), placement));
    if (placedChanged) invalidate(moved);
    if (pendingChanged) invalidate(pendingMoved);
    return { readings, draft: { ...draft, resolved: resolvedDraft }, action };
  }
  // Bring placement to the page as it is now, the changes the walk hasn't reported
  // yet included (readings/passages.js, `drainReading`), placing again the threads they touched:
  // those whose quote's copies, or the words beside them its resolution read, changed
  // (readings/passages.js, `quotesChanged`), placed or not, and those whose section's id came or
  // went, or that stand under an element whose own id changed. Each is placed again,
  // kept where it stands as it stood, or no longer placed, and the draft is resolved
  // again. Those who hear hear which threads changed: at once, where the reader is the
  // hit test, which reads the marks they paint next; after the script, where the reader
  // is a view reading placement as it draws (`placedAt`), so a draw changes nothing
  // another draw has read.
  function settle(heardNow: boolean = true) {
    const heard = drainReading();
    if (heard) hear(heard);
    if (stale && anchoringIsReady()) {
      stale = false;
      const ids = new Set<string>();
      const changed = quotesChanged(seen);
      seen = changed.version;
      for (const quote of changed.quotes)
        for (const id of byQuote.get(quote) ?? []) ids.add(id);
      for (const name of renamedIds)
        for (const id of bySection.get(name) ?? []) ids.add(id);
      for (const element of renamedElements)
        for (const [node, at] of inNode)
          if (under(node, element)) for (const id of at) ids.add(id);
      renamedIds.clear();
      renamedElements.clear();
      for (const id of ids) {
        if (id === DRAFT) {
          const was = pendingPlaced;
          note(DRAFT, was, false);
          pendingPlaced = placePending(was);
          note(DRAFT, pendingPlaced, true);
          if (!samePlacement(was ?? undefined, pendingPlaced ?? undefined))
            unheard.add(DRAFT);
          continue;
        }
        const anchor = byId.get(id)?.anchor ?? savedAnchors.get(id);
        if (!anchor) continue;
        const was = placed.get(id);
        note(id, was, false);
        const placement = place(anchor, was, !anchor.quote);
        if (placement) placed.set(id, placement);
        else placed.delete(id);
        note(id, placement, true);
        if (!samePlacement(was, placement)) unheard.add(id);
      }
      if (unheard.size && !heardNow) afterScript(tell);
    }
    if (heardNow) tell();
  }
  function tell() {
    if (!unheard.size) return;
    const pending = unheard.delete(DRAFT);
    const placedChanged = unheard.size > 0;
    const change = {
      threads: [...unheard].filter((id) => !id.startsWith(SAVED)),
      pending,
    };
    unheard.clear();
    if (placedChanged) invalidate(moved);
    if (pending) invalidate(pendingMoved);
    for (const hear of hearers) hear(change);
  }
  // Where a thread stands, a saved draft and the pending composer, read through `get`,
  // or once with `readAtom`: placement settled first, so a read in the task that changed
  // the page reads after the change, which no atom has heard yet, then followed by the
  // view reading it, which hears it move once its hearers are told (`tell`), after the
  // script.
  function settledFor(get: AtomRead, which: Invalidation) {
    settle(false);
    get(which);
  }
  function placedAt(get: AtomRead, id: string | null | undefined) {
    settledFor(get, moved);
    return id == null ? undefined : placed.get(names.get(id)?.id ?? id);
  }
  function savedAt(get: AtomRead, context: string) {
    settledFor(get, moved);
    return placed.get(SAVED + context);
  }
  function pendingAt(get: AtomRead) {
    settledFor(get, pendingMoved);
    return pendingPlaced;
  }
  // Placement's hearing of the page's words, through the document's walk
  // (readings/passages.js, `PageWalk`): each change the walk tells reaches placement in
  // the microtask after the walk hears it, on the scheduler Leaf's roots draw with, so
  // no frame paints placement older than a change the browser has reported.
  const layer = Layer.effectDiscard(
    Effect.gen(function* () {
      const walk = yield* PageWalk;
      yield* Stream.runForEach(walk.changes, (change) =>
        Effect.sync(() => hear(change)),
      ).pipe(
        Effect.provideService(Scheduler.Scheduler, syncScheduler),
        Effect.forkScoped({ startImmediately: true }),
      );
    }),
  );
  return Object.freeze({
    read,
    settle,
    layer,
    hearPlaced: (hear: (placed: Placed) => void) => {
      hearers.add(hear);
      return () => void hearers.delete(hear);
    },
    // Which placement of every thread and saved draft stands, as a reading of all of
    // them follows it, as the margin's does: a count that moves whenever one of them is
    // placed again. A reading settles nothing; the reader that reads where each stands
    // (`placedAt`) settles placement first, and a move that settling finds moves this.
    followPlacements: (get: AtomRead) => get(moved),
    placedAt,
    // Where the saved comment draft with this context stands, placed as a thread is.
    savedAt,
    pendingAt,
    tracks: (id: string) => byId.has(names.get(id)?.id ?? id),
  });
}

export const anchorPlacement = createAnchorPlacement();
