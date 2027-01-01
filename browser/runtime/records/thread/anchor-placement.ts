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
   package's reader once it has drawn its parts (records/thread/primary-reader.js), since
   what a reader draws can hold an element an anchor names; a revision's draw
   (features/version.js); a widget's seat turning rendered (host/widget-host.js); a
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
  Reactivity,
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
import { afterScript } from "../../base/rendering.js";
import { placePoints } from "../../readings/anchor-line.js";
import { threadNames } from "../../state/thread/model.js";
import { messageHolding } from "./selectors.js";
import { threadList } from "./state.js";
import { draftAnchor, draftsAtom } from "../drafts.js";
import { alike, sameFields } from "../../base/snapshot.js";
import { syncScheduler } from "../../base/effect-runtime.js";
import { followKeys, invalidateKeys, type AtomRead } from "../../base/state-atom.js";
import { inChrome } from "../../base/ui-marks.js";
import { LAYOUT } from "../../shared/widget-events.js";

import type { CompleteUnion } from "../../../types/contract.js";
import type { Anchor } from "../../../types/domain.js";
import type { Segment } from "../../readings/passages.js";

/** Where anchor placement puts a thread, a saved draft or the comment being composed, as
 * the readers it serves read it. */
export type Thread = ReturnType<typeof threadList>[number];
type ResolvedTarget = CompleteUnion<
  import("../../readings/resolved-target.js").ResolvedTarget & { message?: string }
>;
export type Placement = ResolvedTarget & {
  messageTarget: ReturnType<typeof messageHolding>;
  point: Element | null;
  pointRow: string | null;
  pointWords: string | null;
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
// A reading that follows one thread, saved draft or the comment box's anchor (`DRAFT`)
// through `get` reads it again as placement tells it placed again (`tell`), and a
// reading of another doesn't, by its key (base/state-atom.js, `followKeys`).
const placedKey = (key: string) => `placed:${key}`;

/** Per-registry placement index published while an `AnchorPlacement` Layer is open.
 *  Mutations update `placed` and `names` in place and notify only touched keys via
 *  `reactivity`, keeping selective invalidation while isolating separate registries. */
type PlacementIndex = {
  readonly placed: Map<string, Placement>;
  names: Map<string, Thread>;
  readonly reactivity: Reactivity.Reactivity;
  closed: boolean;
};

const placementIndexAtom = Atom.keepAlive(Atom.make<PlacementIndex | null>(null));

const readPlacedAt = (
  index: PlacementIndex,
  get: AtomRead,
  id: string | null | undefined,
) => {
  if (id == null) return undefined;
  const key = index.names.get(id)?.id ?? id;
  followKeys(get, [placedKey(key)], index.reactivity);
  return index.placed.get(key);
};

const readSavedAt = (index: PlacementIndex, get: AtomRead, context: string) => {
  const key = SAVED + context;
  followKeys(get, [placedKey(key)], index.reactivity);
  return index.placed.get(key);
};

const readPendingAt = (index: PlacementIndex, get: AtomRead) => {
  followKeys(get, [placedKey(DRAFT)], index.reactivity);
  return index.placed.get(DRAFT);
};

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
  index: PlacementIndex,
  walk: PageWalkService,
  following: () => PlacementInput | null,
  moves: () => void,
) {
  const { placed, reactivity } = index;
  // What the last reading placed: the threads, by id, and the drafts' anchors, the saved
  // ones' and the comment box's (`DRAFT`), each filed by the quote it names and by its
  // section; and what is placed again that placement has yet to tell.
  let threads: readonly Thread[] = [];
  let drafts = new Map<string, Anchor>();
  let byQuote = new Map<string, Set<string>>();
  let bySection = new Map<string, Set<string>>();
  const unheard = new Set<string>();
  const file = (map: Map<string, Set<string>>, key: string, id: string) =>
    map.set(key, (map.get(key) ?? new Set()).add(id));

  // A thread's or a draft's placement, as its anchor resolves now: in the message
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
    index.names = threadNames(all);
    threads = all;
    drafts = new Map(saved.map(({ context, anchor }) => [SAVED + context, anchor]));
    if (pending) drafts.set(DRAFT, pending);
    byQuote = new Map();
    bySection = new Map();
    for (const [id, anchor] of [
      ...all.map((thread) => [thread.id, thread.anchor] as const),
      ...drafts,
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
        pointable.push({ key: thread.id, target, placement });
    }
    const pointed = placePoints(
      pointable,
      new Set(all.map((thread) => thread.id)),
      pass,
    );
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
    for (const [id, anchor] of drafts) {
      const placement = place(anchor, before.get(id), false, pass);
      if (placement) placed.set(id, placement);
    }
    const again = new Set(unheard);
    unheard.clear();
    for (const id of new Set([...before.keys(), ...placed.keys()]))
      if (!samePlacement(before.get(id), placed.get(id))) again.add(id);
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
      const anchor = index.names.get(id)?.anchor ?? drafts.get(id);
      if (!anchor) continue;
      const was = placed.get(id);
      const placement = place(anchor, was, !anchor.quote, pass);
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
    invalidateKeys([...again].map(placedKey), reactivity);
    return true;
  }
  const tracks = (id: string) => index.names.has(id);
  const placeUnread = (id: string) => {
    if (!tracks(id)) placeAgain();
  };
  return Object.freeze({
    read,
    placeAgain,
    placeUnread,
    hear,
    // Where a thread stands, read through `get`, or once with `readAtom`: by a thread
    // placement has yet to read too, which it then hears placed.
    placedAt: (get: AtomRead, id: string | null | undefined) =>
      readPlacedAt(index, get, id),
    // Where the saved comment draft with this context stands, placed as a thread is.
    savedAt: (get: AtomRead, context: string) => readSavedAt(index, get, context),
    // Where the comment box's anchor stands.
    pendingAt: (get: AtomRead) => readPendingAt(index, get),
    tracks,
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
 *  place one change is reported and the next is heard. Reactive readers (`placedThread`,
 *  `savedDraftPlace`, `pendingPlacement`, `placesThread`) read the registry-owned index
 *  directly through `get`; imperative callers yield `AnchorPlacement`. */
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
        const index: PlacementIndex = {
          placed: new Map(),
          names: new Map(),
          reactivity: yield* Reactivity.make,
          closed: false,
        };
        const previous = registry.get(placementIndexAtom);
        Atom.batch(() => registry.set(placementIndexAtom, index));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            index.closed = true;
            if (registry.get(placementIndexAtom) === index)
              Atom.batch(() =>
                registry.set(
                  placementIndexAtom,
                  previous && !previous.closed ? previous : null,
                ),
              );
          }),
        );
        const follows = followed(pending);
        const { hear, ...placement } = createAnchorPlacement(
          index,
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

/** Where a thread stands, by its id or a name it goes by, read through `get`. */
export const placedThread = (get: AtomRead, id: string | null | undefined) => {
  const index = get(placementIndexAtom);
  return index ? readPlacedAt(index, get, id) : undefined;
};
/** Where the saved comment draft with this context stands, read through `get`. */
export const savedDraftPlace = (get: AtomRead, context: string) => {
  const index = get(placementIndexAtom);
  return index ? readSavedAt(index, get, context) : undefined;
};
/** Where the comment box's anchor stands, read through `get`. */
export const pendingPlacement = (get: AtomRead) => {
  const index = get(placementIndexAtom);
  return index ? readPendingAt(index, get) : undefined;
};
/** Whether the last placement placed the thread with this id or name, read through `get`. */
export const placesThread = (get: AtomRead, id: string) =>
  get(placementIndexAtom)?.names.has(id) ?? false;
