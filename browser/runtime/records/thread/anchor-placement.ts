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

   Placement is the one record of where each passage stands, a service of the document
   (`AnchorPlacement`) built over the page's walk (readings/passages.js, `PageWalk`). It
   follows what it places itself (`followed`): the threads, the comment box's draft and
   the saved comment drafts, with what a resolution of their anchors reads besides the
   page's nodes, the document shown, the settlements that take words off it and whether
   anchoring has begun. Each moves as a reading of the application, which the document's
   root draws, and a widget's seat draws the words a passage resolves in as it draws
   that reading, so placement places every anchor (`read`) once the root has drawn a
   reading that moved any of them (`PlaceThreads`, `drawn`), and not before. It also
   places every anchor again when asked to (`placeAgain`), by the thread pass once a
   primary reader has drawn (records/thread/presentation.js), since what a reader draws
   can hold an element an anchor names, as the floating panel's card of a thread holds
   its messages' elements. And it hears each change the walk tells (`hear`), and places
   again at once the threads that change touched: those filed under a quote whose
   copies, or the words beside them, the change moved, or that stands under an element
   whose own id changed (readings/quote-search.js, `told`), and those naming a section
   whose id came or went. A reader only reads it. One in the task that made a change
   drains the walk first (`drainReading`), which tells placement the change before the
   drain returns, so it reads placement after the change.

   It tells which threads it placed again (`changes`), with where each now stands,
   whatever placed them: a change to the page's words after the script, and a reading
   as it places it, so a draw changes nothing another draw has read. A reading that
   follows one thread, saved draft or the comment box's anchor through `get` reads it
   again as that one is placed again (`placedAt`, `savedAt`, `pendingAt`), one
   placement has yet to read included, and a reading of another doesn't.

   What a quote's resolution reads, and how a change to each reaches placement:
   - the page's reading, its words, the edges and fences between them, the order its
     trees are read in, and each word's block: the page's index of quotes keeps every
     copy of each quote the threads name, placed or not, and the words a resolution read
     beside a copy to tell copies apart, and tells which quotes a change moved: words
     moved, a copy gone, a second copy anywhere, or lost words put back. Registry
     vocabulary and settled slots change the reading through the same door;
   - the text nodes a change wrote or took out, whose live ranges the DOM moved and
     which may have moved into or out of a section at the same place in the reading:
     the index counts the copies standing in them moved;
   - the section an anchor names, found by its id among the page's elements and declared
     shadow trees, and which section holds each copy: the walk tells the ids that came
     or went, and the index the quotes with a copy under an element whose own id
     changed;
   - the thread's messages and the drafts' anchors: application state, which placement
     follows itself (`followed`);
   - for a quote in a datum, the datum's source, identity and revision attributes and
     whether its widget reported a draw, and for a passage across data its words as
     well, since the index keeps a quote's copies within one piece of the reading and
     such a passage stands across several: those reach placement only through the
     thread pass a widget's draw claims, which places every anchor again
     (`placeAgain`);
   - for an agent's quote found in a widget's data (readings/anchor-resolution.js,
     `quoteInData`), which datums its section holds and whether a closed box hides
     each: a datum drawn or replaced reaches placement as above, and a box opened or
     closed reaches it at the next placement, which finds the copy now open.
   A change elsewhere, as a counter a widget redraws each frame, touches no quote, and
   placement reads nothing of the page for it. */
import {
  anchoringIsReady,
  readingPass,
  resolveAnchor,
  type ReadingPass,
} from "../../readings/anchor-resolution.js";
import {
  resolvedInMessage,
  sameSegments,
  targetElement,
} from "../../readings/resolved-target.js";
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  Layer,
  PubSub,
  Renderer,
  Stream,
  Subscription,
} from "/vendor/effect-ui.js";
import {
  PageWalk,
  settlementsWith,
  type PageWalkService,
  type WordsChange,
} from "../../readings/passages.js";
import { rangeOf, segmentBounds } from "../../readings/passage-geometry.js";
import { afterScript } from "../../base/rendering.js";
import { getService } from "../../base/document-context.js";
import { placePoints } from "../../readings/pointed-place.js";
import { threadKey, threadNames } from "../../state/thread/model.js";
import { messageHolding } from "./selectors.js";
import { threadCollectionAtom, threadNamed, threadStateAtom } from "./state.js";
import { alike, draftAnchor, draftsAtom } from "../drafts.js";
import { runtimeAtoms } from "../../state/context.js";
import { sameFields } from "../../base/snapshot.js";
import { followKeys, invalidateKeys, type AtomRead } from "../../base/state-atom.js";
import { inChrome } from "../../base/ui-marks.js";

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
/** The comment box's draft as placement reads it, through `get`: whether the box is open,
 *  and the anchor it is written on. */
export type BoxDraft = (get: AtomRead) => Pick<ThreadDraft, "open" | "anchor">;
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
    anchor.element && !anchor.detached ? messageHolding(anchor.element) : null;
  return held &&
    threads.some((thread) => thread.msgs.some(({ id }) => id === held.message))
    ? held
    : null;
}

// A range over each of a passage's segments, which the comment marks paint: the last
// reading's own where they still stand where this reading resolved the passage, so a
// reading that moves nothing keeps the ranges the comment marks painted and indexed. A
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
/** Which threads, and whether the comment box's anchor, a change to the page's words
 * placed again (`changes`), each with where it stands now: undefined where a thread
 * stands nowhere. */
export type Placed = {
  readonly threads: ReadonlyMap<string, Placement | undefined>;
  readonly pending: { readonly placement: PendingPlacement } | null;
};

// What placement follows (the header), each part one value while it stands as it was, so
// a reading that moves none of them places nothing: the threads; the comment box's draft;
// the saved comment drafts, each by its context and the words it is about, for a reply's
// or a rewrite's draft is about no place on the page, so one starting or ending, as a
// reply's first words do, moves nothing here; and what their resolution reads besides
// the page's nodes.
function followed(boxDraft: BoxDraft) {
  const draft = Atom.make((get) => {
    const { open, anchor } = boxDraft(get);
    return { open, anchor };
  }).pipe(Atom.withEquality(sameFields));
  const saved = Atom.make((get) =>
    get(draftsAtom).flatMap((each) => {
      const anchor = draftAnchor(each);
      if (!anchor || each.part !== "comment") return [];
      return [{ context: each.context, anchor }];
    }),
  ).pipe(Atom.withEquality(alike));
  return Atom.make((get) => ({
    threads: get(threadCollectionAtom).threads,
    draft: get(draft),
    saved: get(saved),
    document: get(runtimeAtoms.document),
    settled: settlementsWith(get),
    ready: anchoringIsReady(get),
  })).pipe(Atom.withEquality(sameFields));
}
type Followed = Atom.Type<ReturnType<typeof followed>>;

function createAnchorPlacement(
  walk: PageWalkService,
  publish: (placed: Placed) => void,
  following: () => Followed,
) {
  const placed = new Map<string, Placement>();
  // A reading that follows one thread, saved draft or the comment box's anchor
  // (`DRAFT`) through `get` reads it again as placement tells it placed again (`tell`),
  // and a reading of another doesn't, by its key (base/state-atom.js, `followKeys`).
  const placedKey = (key: string) => `placed:${key}`;
  const moved = (keys: ReadonlySet<string>) => invalidateKeys([...keys].map(placedKey));
  let pendingPlaced: ReturnType<typeof resolveAnchor> = null;
  let pendingAnchor: Anchor | null = null;
  let names = new Map<string, Thread>();
  // The threads the last reading placed: all of them, by id, by each quote their anchors
  // name and by each section, the draft's anchor among them (`DRAFT`); and the threads
  // placed again that placement has yet to tell.
  let threads: readonly Thread[] = [];
  let savedAnchors = new Map<string, Anchor>();
  let byQuote = new Map<string, Set<string>>();
  let bySection = new Map<string, Set<string>>();
  const unheard = new Set<string>();
  const file = (map: Map<string, Set<string>>, key: string, id: string) =>
    map.set(key, (map.get(key) ?? new Set()).add(id));

  // A thread's or a saved draft's placement, as its anchor resolves now: in the message
  // holding the element it names where the page doesn't hold it, and over its passage
  // the ranges `was` had where they still stand; a pointed row (`placePoints`) is a
  // presentation's to give. Each pass that places many anchors reads each widget's data
  // and each datum's words once for all of them (`pass`).
  function place(
    anchor: Anchor,
    was: Placement | undefined,
    keepsPoint: boolean,
    pass: ReadingPass,
  ): Placement | undefined {
    const found = resolveAnchor(anchor, pass);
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
  // they still stand, as a thread's is (`place`), so the comment marks mark the draft's
  // words from ranges a reading that moves nothing keeps, as it marks a thread's.
  function placePending(was: ReturnType<typeof resolveAnchor>, pass: ReadingPass) {
    const resolved = pendingAnchor ? resolveAnchor(pendingAnchor, pass) : null;
    if (resolved?.kind === "passage")
      resolved.ranges = liveRanges(was, resolved.segments);
    return resolved;
  }

  // Every placement as the page stands now, which its readers take through `get`
  // (`placedThread`, `pendingPlacement`).
  function read({
    threads: all,
    draft,
    saved,
  }: {
    threads: readonly Thread[];
    draft: Pick<ThreadDraft, "open" | "anchor">;
    saved: readonly { context: string; anchor: Anchor }[];
  }) {
    if (!anchoringIsReady()) return;
    // What the walk holds unheard is heard first, so `hear` places nothing this reading
    // goes on to place from the page as it stands.
    walk.drain();
    const pass = readingPass();
    const before = new Map(placed);
    placed.clear();
    // Names for the threads this read placed, so `placedAt` answers from the same
    // reading as `placed` until the next read, not from a later publication.
    names = threadNames(all);
    threads = all;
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
      if (anchor?.element) file(bySection, anchor.element, id);
    }
    walk.quotes.trackQuotes(byQuote.keys());
    const pointable = [];
    for (const thread of all) {
      if (!thread.anchor) continue;
      const placement = place(thread.anchor, before.get(thread.id), false, pass);
      if (!placement) continue;
      const target = targetElement(placement) ?? placement.place;
      placed.set(thread.id, placement);
      if (!thread.resolved && !thread.anchor.part && target)
        pointable.push({ id: thread.id, key: threadKey(thread), target, placement });
    }
    const pointed = placePoints(pointable, new Set(all.map(threadKey)), pass);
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
      const placement = place(anchor, before.get(id), false, pass);
      if (placement) placed.set(id, placement);
    }
    const resolvedDraft = placePending(pendingPlaced, pass);
    const pendingChanged = !samePlacement(
      pendingPlaced ?? undefined,
      resolvedDraft ?? undefined,
    );
    pendingPlaced = resolvedDraft;
    // This reading placed every anchor, those a change placed again before it included:
    // what placement had yet to tell, it tells with the rest.
    const again = new Set(unheard);
    unheard.clear();
    for (const id of new Set([...before.keys(), ...placed.keys()]))
      if (!samePlacement(before.get(id), placed.get(id))) again.add(id);
    if (pendingChanged) again.add(DRAFT);
    told(again);
  }
  // What placement last placed from (`following`), so a draw of the root that moved
  // none of it places nothing.
  let placedFrom: Followed | null = null;
  // Every anchor placed again as the page stands now, from what placement follows.
  function placeAgain() {
    placedFrom = following();
    read(placedFrom);
  }
  // Placement as a change to the page's words leaves it (readings/passages.js,
  // `WordsChange`): the threads filed under a quote it moved or a section whose id came
  // or went are each placed again, kept where they stand as they stood, or no longer
  // placed, and the draft is resolved again where its anchor is among them. Those who
  // hear hear which changed after the script (`tell`). A change that touches none reads
  // nothing of the page. A thread whose section came, went or moved is told even where
  // placing it again finds what it found before: the element it falls back to while
  // its words stand nowhere (records/thread/placement.js, `resolveThreadPlace`), or the
  // parts of the page around where it stands, may be another, and the readers that file
  // threads by where they stand follow placement alone.
  function hear({ quotes, ids }: WordsChange) {
    const sectioned = new Set<string>();
    for (const name of ids)
      for (const id of bySection.get(name) ?? []) sectioned.add(id);
    const touched = new Set(sectioned);
    for (const quote of quotes)
      for (const id of byQuote.get(quote) ?? []) touched.add(id);
    if (!touched.size || !anchoringIsReady()) return;
    const pass = readingPass();
    for (const id of touched) {
      if (id === DRAFT) {
        const was = pendingPlaced;
        pendingPlaced = placePending(was, pass);
        if (
          sectioned.has(DRAFT) ||
          !samePlacement(was ?? undefined, pendingPlaced ?? undefined)
        )
          unheard.add(DRAFT);
        continue;
      }
      const anchor = names.get(id)?.anchor ?? savedAnchors.get(id);
      if (!anchor) continue;
      const was = placed.get(id);
      const placement = place(anchor, was, !anchor.quote, pass);
      if (placement) placed.set(id, placement);
      else placed.delete(id);
      if (sectioned.has(id) || !samePlacement(was, placement)) unheard.add(id);
    }
    if (unheard.size) afterScript(tell);
  }
  // Tell what a change to the page's words placed again, once the script ends.
  function tell() {
    if (!unheard.size) return;
    const again = new Set(unheard);
    unheard.clear();
    told(again);
  }
  // Tell which threads, saved drafts and the comment box's anchor were placed again:
  // those reading through `get` read placement again, and those who hear `changes` hear
  // the threads and the box's anchor, with where each now stands.
  function told(again: ReadonlySet<string>) {
    if (!again.size) return;
    const pending = again.has(DRAFT) ? { placement: pendingPlaced } : null;
    const threads = new Map<string, Placement | undefined>();
    for (const id of again)
      if (id !== DRAFT && !id.startsWith(SAVED)) threads.set(id, placed.get(id));
    moved(again);
    if (threads.size || pending) publish({ threads, pending });
  }
  return Object.freeze({
    read,
    placeAgain,
    // The document's root has drawn (`PlaceThreads`): where what placement follows moved
    // since it last placed, it places every anchor again, and says whether it did.
    drawn() {
      if (following() === placedFrom) return false;
      placeAgain();
      return true;
    },
    hear,
    // Where a thread stands, read through `get`, or once with `readAtom`: by a thread
    // placement has yet to read too, which it then hears placed.
    placedAt(get: AtomRead, id: string | null | undefined) {
      if (id == null) return undefined;
      // A thread the log has answered since the last read stands where it stood under
      // its pending name until placement reads it again, found by its key, which the
      // answer doesn't change.
      const answered = names.has(id) ? null : threadNamed(id, get(threadStateAtom));
      const key = names.get(id)?.id ?? (answered && names.get(answered.key)?.id) ?? id;
      followKeys(get, [placedKey(key)]);
      return placed.get(key);
    },
    // Where the saved comment draft with this context stands, placed as a thread is.
    savedAt(get: AtomRead, context: string) {
      followKeys(get, [placedKey(SAVED + context)]);
      return placed.get(SAVED + context);
    },
    // Where the comment box's anchor stands.
    pendingAt(get: AtomRead) {
      followKeys(get, [placedKey(DRAFT)]);
      return pendingPlaced;
    },
    tracks: (id: string) => names.has(id),
  });
}

export type AnchorPlacementService = Omit<
  ReturnType<typeof createAnchorPlacement>,
  "hear"
> & {
  /** Which threads and whether the comment box's anchor placement placed again, with
   *  where each now stands (`Placed`): what a change to the page's words moved, after
   *  the script, and what a reading moved, as it places it. */
  readonly changes: Stream.Stream<Placed>;
};

/** Where each thread, saved draft and the comment box's anchor stands, for one document:
 *  a scoped Layer of the document's services, built over its walk (`PageWalk`), which it
 *  hears for as long as the document stands, placing the comment box's draft `boxDraft`
 *  reads. A failure to place one change is reported and the next is heard. Code outside
 *  Effect reaches it through the functions below, which look it up in the document's
 *  context. */
export class AnchorPlacement extends Context.Service<
  AnchorPlacement,
  AnchorPlacementService
>()("leaf/AnchorPlacement") {
  static readonly layer = (boxDraft: BoxDraft) =>
    Layer.effect(
      AnchorPlacement,
      Effect.gen(function* () {
        const walk = yield* PageWalk;
        const registry = yield* AtomRegistry.AtomRegistry;
        // Mounted for as long as the document stands, so it stays one value while what
        // it reads does.
        const follows = followed(boxDraft);
        yield* Effect.acquireRelease(
          Effect.sync(() => registry.mount(follows)),
          (unmount) => Effect.sync(unmount),
        );
        const changes = yield* PubSub.unbounded<Placed>();
        yield* Effect.addFinalizer(() => PubSub.shutdown(changes));
        const { hear, ...placement } = createAnchorPlacement(
          walk,
          (placed) => PubSub.publishUnsafe(changes, placed),
          () => registry.get(follows),
        );
        yield* Stream.runForEach(walk.changes, (change) =>
          Effect.sync(() => hear(change)).pipe(
            Effect.ignoreCause({ log: "Unhandled", message: "anchor placement" }),
          ),
        ).pipe(Effect.forkScoped({ startImmediately: true }));
        return AnchorPlacement.of({ ...placement, changes: Stream.fromPubSub(changes) });
      }),
    );
}

/** The document root's turn of placement (document-root.ts): after each flush of the
 *  root, placement places every anchor again where what it follows moved since it last
 *  placed (`drawn`), once the words the root drew for that reading stand. */
export const PlaceThreads = Subscription.make("leaf/PlaceThreads", [], () =>
  Effect.gen(function* () {
    const { drawn } = yield* AnchorPlacement;
    yield* Renderer.onFlush({ after: drawn });
    return yield* Effect.never;
  }).pipe(Effect.scoped, Stream.fromEffect, Stream.drain),
);

/** A Layer that hears each change placement tells (`changes`) for as long as the
 *  document stands, as a view outside Effect UI that draws where passages stand does:
 *  a failure to draw one is reported, under `what`, and the next is heard. */
export const hearPlacements = (what: string, hear: (placed: Placed) => void) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const { changes } = yield* AnchorPlacement;
      yield* Stream.runForEach(changes, (placed) =>
        Effect.sync(() => hear(placed)).pipe(
          Effect.ignoreCause({ log: "Unhandled", message: what }),
        ),
      ).pipe(Effect.forkScoped({ startImmediately: true }));
    }),
  );

// The document's placement, for code outside Effect: the one lookup of it in the
// document's context. A Layer or Mount takes it with `yield* AnchorPlacement`.
const placement = () => getService(AnchorPlacement);

/** Every anchor placed again as the page stands now (`AnchorPlacementService["placeAgain"]`). */
export const placeAgain = () => placement().placeAgain();
/** Where a thread stands, by its id or a name it goes by, read through `get`. */
export const placedThread = (get: AtomRead, id: string | null | undefined) =>
  placement().placedAt(get, id);
/** Where the saved comment draft with this context stands, read through `get`. */
export const savedDraftPlace = (get: AtomRead, context: string) =>
  placement().savedAt(get, context);
/** Where the comment box's anchor stands, read through `get`. */
export const pendingPlacement = (get: AtomRead) => placement().pendingAt(get);
/** Whether the last placement placed the thread with this id or name. */
export const placesThread = (id: string) => placement().tracks(id);
