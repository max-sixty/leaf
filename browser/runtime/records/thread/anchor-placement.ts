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
   follows the application's state it places (`followed`): the threads, the anchor the
   comment box is open on and the saved comment drafts, and whether anchoring has opened
   (readings/anchor-resolution.js, `anchoringIsReady`), so it first places as the page's
   scripts have run. Each resolves against the page as it
   stands, so placement places every anchor (`read`) as one of them moves, in the task
   that moved it, and needs no draw first: a draft saved in another tab is placed before
   anything on this page draws it. What does need a draw first reaches placement from
   the draw that owns it, which asks it to place every anchor again (`placeAgain`): a
   package's reader once it has drawn its parts (records/thread/presentation.js), since
   what a reader draws can hold an element an anchor names; a revision's draw
   (features/version.js); a widget's seat turning rendered (host/widget-seat.js); a
   widget's data changing (records/projection/data.js); a travel that has a widget draw
   the part a thread is on (features/anchor-travel.js); and authored content saying its
   layout changed (`lf-layout`, `asksToPlaceAgain`), which can show or hide what an
   anchor names, once for all that say so in a task, as the task ends. And placement
   hears each change the walk tells (`hear`), and places again at once the threads that
   change touched: those filed under a quote the change can have moved
   (readings/quote-search.js, `moved`), and those naming a section whose id came or
   went. A reader only reads it. One in the task that made a change drains the walk
   first (`drainReading`), which tells placement the change before the drain returns, so
   it reads placement after the change.

   A reading that follows one thread, saved draft or the comment box's anchor through
   `get` reads it again as that one is placed again (`placedAt`, `savedAt`, `pendingAt`),
   one placement has yet to read included, and a reading of another doesn't: a move a
   reading makes as it places, and a change to the page's words after the script, so a
   draw changes nothing another draw has read. Each move it finds itself, from what it
   follows or from the walk, also tells the page's geometry (`placed`, the Layer's), whose
   paint and aim stand where placement puts their targets, and so does every call to
   place again (`placeAgain`), since the draw that asks for it moved the page too.

   What a quote's resolution reads, and how a change to each reaches placement:
   - the page's reading, its words, the edges and fences between them, the order its
     trees are read in, and each word's block: the walk names each kept quote a change can
     have moved. A change of vocabulary or of a settlement names every one;
   - the section an anchor names, found by its id among the page's elements and declared
     shadow trees, and which section holds each copy: the walk tells the ids that came or
     went, and names every quote where an element's own id changed;
   - the thread's messages and the drafts' anchors: application state, which placement
     follows itself (`followed`);
   - the document shown, a revision of which reaches placement from its draw
     (features/version.js), and the settlements, which the walk hears;
   - for a quote in a datum, the datum's source, identity and revision attributes and
     whether its widget reported a draw, and for a passage across data its words as
     well, since each datum's words are searched alone: those reach placement only as
     the widget's seat turns rendered or its data changes, which places every anchor
     again (`placeAgain`);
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
  Scheduler,
  Stream,
} from "/vendor/effect-ui.js";
import {
  authoredScope,
  PageWalk,
  pageDocument,
  type PageWalkService,
  type WordsChange,
} from "../../readings/passages.js";
import { rangeOf, segmentBounds } from "../../readings/passage-geometry.js";
import { sameAnchor } from "../../base/anchor-coordinate.js";
import { afterScript } from "../../base/rendering.js";
import { getService } from "../../base/document-context.js";
import { placePoints } from "../../readings/pointed-place.js";
import { threadKey, threadNames } from "../../state/thread/model.js";
import { messageHolding } from "./selectors.js";
import { threadList, threadNamed, threadStateAtom } from "./state.js";
import { alike, draftAnchor, draftsAtom } from "../drafts.js";
import { sameFields } from "../../base/snapshot.js";
import { syncScheduler } from "../../base/effect-runtime.js";
import { followKeys, invalidateKeys, type AtomRead } from "../../base/state-atom.js";
import { inChrome } from "../../base/ui-marks.js";
import { LAYOUT } from "../../lib/widget-events.js";

import type { CompleteUnion } from "../../../types/contract.js";
import type { Anchor } from "../../../types/domain.js";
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
// What placement follows (the header), each part one value while it stands as it was, so
// a reading that moves none of them places nothing: the threads; the anchor the comment
// box is open on (`pending`); and the saved comment drafts, each by its context and the
// words it is about, for a reply's or a rewrite's draft is about no place on the page, so
// one starting or ending, as a reply's first words do, moves nothing here. Nothing,
// until anchoring opens (readings/anchor-resolution.js, `anchoringIsReady`), so
// placement first places as it does.
function followed(pending: (get: AtomRead) => Anchor | null) {
  const saved = Atom.make((get) =>
    get(draftsAtom).flatMap((each) => {
      const anchor = draftAnchor(each);
      return anchor ? [{ context: each.context, anchor }] : [];
    }),
  ).pipe(Atom.withEquality(alike));
  return Atom.make((get) =>
    anchoringIsReady(get)
      ? { threads: threadList(get), pending: pending(get), saved: get(saved) }
      : null,
  ).pipe(Atom.withEquality(sameFields));
}
type PlacementInput = NonNullable<Atom.Type<ReturnType<typeof followed>>>;

function createAnchorPlacement(
  walk: PageWalkService,
  following: () => PlacementInput | null,
  moves: () => void,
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

  // A thread moved to words the page doesn't show, as while the user keeps the version
  // before the one that brought them, stands where it opened if the page still shows that.
  const openedAt = ({ anchor, root }: Thread) =>
    anchor && root.anchor && !sameAnchor(anchor, root.anchor) ? root.anchor : null;
  function placeThread(
    thread: Thread,
    was: Placement | undefined,
    keepsPoint: boolean,
    pass: ReadingPass,
  ) {
    const placement = thread.anchor && place(thread.anchor, was, keepsPoint, pass);
    const opened = openedAt(thread);
    if (!opened || placement?.exact) return placement ?? undefined;
    const before = place(opened, was, keepsPoint, pass);
    return before?.exact ? before : (placement ?? undefined);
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
  // Says whether it placed anything again.
  function read(input: PlacementInput | null) {
    if (!input) return false;
    const { threads: all, pending, saved } = input;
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
    pendingAnchor = pending;
    for (const [id, anchor] of [
      ...all.map((thread) => [thread.id, thread.anchor] as const),
      ...all.map((thread) => [thread.id, openedAt(thread)] as const),
      [DRAFT, pendingAnchor] as const,
      ...savedAnchors,
    ]) {
      if (anchor?.quote) file(byQuote, anchor.quote, id);
      if (anchor?.element) file(bySection, anchor.element, id);
    }
    walk.quotes.trackQuotes(byQuote.keys());
    const pointable = [];
    for (const thread of all) {
      const placement = placeThread(thread, before.get(thread.id), false, pass);
      if (!placement) continue;
      const target = targetElement(placement) ?? placement.place;
      placed.set(thread.id, placement);
      if (!thread.resolved && !thread.anchor?.part && target)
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
    return told(again);
  }
  // Every anchor placed again as the page stands now, from what placement follows, which
  // tells the page's geometry, as the draw that asks for it moved the page.
  const placeAgain = () => {
    read(following());
    moves();
  };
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
    if (!touched.size) return;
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
      const thread = names.get(id);
      const anchor = thread?.anchor ?? savedAnchors.get(id);
      if (!anchor) continue;
      const was = placed.get(id);
      const placement = thread
        ? placeThread(thread, was, !anchor.quote, pass)
        : place(anchor, was, !anchor.quote, pass);
      if (placement) placed.set(id, placement);
      else placed.delete(id);
      if (sectioned.has(id) || !samePlacement(was, placement)) unheard.add(id);
    }
    if (unheard.size) afterScript(tell);
  }
  // Tell what a change to the page's words placed again, once the script ends and the
  // walk has heard all of it, so words a script lifts out and sets down again, as a
  // widget staging them does, are told only where they end.
  function tell() {
    walk.drain();
    if (!unheard.size) return;
    const again = new Set(unheard);
    unheard.clear();
    if (told(again)) moves();
  }
  // Tell which threads, saved drafts and the comment box's anchor were placed again,
  // which those reading each through `get` read again, and say whether any was.
  function told(again: ReadonlySet<string>) {
    if (!again.size) return false;
    moved(again);
    return true;
  }
  return Object.freeze({
    read,
    placeAgain,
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
>;

/** Where each thread, saved draft and the comment box's anchor stands, for one document:
 *  a scoped Layer of the document's services, built over its walk (`PageWalk`), which it
 *  hears for as long as the document stands, placing the anchor `pending` reads the
 *  comment box open on and telling `placed` of each move it finds itself. A failure to
 *  place one change is reported and the next is heard. Code outside Effect reaches it
 *  through the functions below, which look it up in the document's context. */
export class AnchorPlacement extends Context.Service<
  AnchorPlacement,
  AnchorPlacementService
>()("leaf/AnchorPlacement") {
  static readonly layer = ({
    pending,
    placed,
  }: {
    pending: (get: AtomRead) => Anchor | null;
    placed: () => void;
  }) =>
    Layer.effect(
      AnchorPlacement,
      Effect.gen(function* () {
        const walk = yield* PageWalk;
        const registry = yield* AtomRegistry.AtomRegistry;
        const follows = followed(pending);
        const { hear, ...placement } = createAnchorPlacement(
          walk,
          () => registry.get(follows),
          placed,
        );
        // What placement follows, from as it stands now, on Effect UI's sync Scheduler, so
        // each move is placed in the task that made it, before the frame shows it.
        yield* Stream.runForEach(Atom.toStream(follows), (now) =>
          Effect.sync(() => {
            if (placement.read(now)) placed();
          }).pipe(
            Effect.ignoreCause({ log: "Unhandled", message: "anchor placement" }),
          ),
        ).pipe(
          Effect.forkScoped({ startImmediately: true }),
          Effect.provideService(Scheduler.Scheduler, syncScheduler),
        );
        yield* Stream.runForEach(walk.changes, (change) =>
          Effect.sync(() => hear(change)).pipe(
            Effect.ignoreCause({ log: "Unhandled", message: "anchor placement" }),
          ),
        ).pipe(Effect.forkScoped({ startImmediately: true }));
        const layoutChanged = (event: Event) => {
          if (asksToPlaceAgain(event)) afterScript(placement.placeAgain);
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => document.addEventListener(LAYOUT, layoutChanged)),
          () => Effect.sync(() => document.removeEventListener(LAYOUT, layoutChanged)),
        );
        return AnchorPlacement.of(placement);
      }),
    );
}

/** Whether authored content saying its layout changed (`lf-layout`) can have moved what
 *  an anchor names: the page's, and a message's markup, whose authored document is its
 *  body (`authoredScope`) though it stands in the runtime's chrome. The chrome's own
 *  scaffolding holds none, so a Threads card opening or closing asks for nothing. */
const asksToPlaceAgain = (event: Event) => {
  const target = event.target;
  return (
    target instanceof Node &&
    !(inChrome(target) && authoredScope(target) === pageDocument())
  );
};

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
/** Every anchor placed again where the last placement didn't place the thread with
 *  this id or name, as a route to a thread started in its task asks
 *  (records/thread/destination.js). */
export const placeUnread = (id: string) => {
  if (!placesThread(id)) placeAgain();
};
