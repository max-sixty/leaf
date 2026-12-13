/* Thread presentation across widget outlets, the primary reader and the margin.

   This owner receives records and narrow view capabilities. It never reads delivery,
   assembles protocol events, or imports state application. It reads the published fold
   for every textual/geometry view. It is an epoch presenter: the publication claims its
   region, and the pass paints it once Effect UI has drawn the widgets, so the provenance
   words each widget's Seat draws are on the page before the thread's passages resolve.
   Its presentation ticket commits the thread surfaces together with the primary reader's
   preparation, and stands until the widgets of the messages that reader drew are
   presented, which no surface's drawing waits for. Which outlet draws each thread is
   state (outlets.js): the outlets the widgets offer and those the primary reader's view
   draws, which the reading holds, so an outlet drawn or taken away claims the region.
   The seats, the composer and the primary reader's parts commit together after every
   required member is ready. The region's reading holds everything of Leaf's the paint
   draws from (`readRegion`), so a change to any of it claims the region, and the paint,
   before and after it waits for preparation, draws from that reading alone. When each
   message was said its drawing follows itself (transcript.js, `SaidTime`). A caller that
   must wait for a paint before it places a thread claims it through `present`, and so
   does placement as it places a thread or the comment box again after a script
   (anchor-placement.js, `changes`).
   The pass paints no other owner's region: what it decides about a thread reaches the
   margin as readings the margin's paint follows (records/thread/anchor-placement.js `placedAt`,
   outlets.js `seatedThreadsAtom`), so a commit that moves one has the margin
   repainted before the pass settles, and one that moves none leaves it drawn once.
   Reply continuity begins once the margin has committed, since the route it lands on
   may be a margin card, and runs independently: its selected route may itself need
   this renderer to finish. Its caret follows the actual returned editor; its failures
   reach the page's existing asynchronous error channel. */
import { Atom, Cause, Effect } from "/vendor/effect-ui.js";
import { nextRender } from "../../lib/frame-pass.js";
import { LayerClient } from "../../transport/layer-client.js";
import { getService } from "../../base/document-context.js";
import { threadCollectionAtom } from "./state.js";
import { holdThreadPlace } from "./focus.js";
import { holdReplyCompositions, replySessionsAtom } from "./replies.js";
import { createPrimaryReader, type PrimaryParts } from "./primary-reader.js";
import { declareOutletSide, seatThreads, surfaceFocusTarget } from "./surfaces.js";
import {
  composerOutlet,
  outletsOf,
  seatedThreadsAtom,
  type PartOffer,
} from "./outlets.js";
import {
  beginThreadSeats,
  commitThreadSeats,
  retainThreadSeats,
  surfaceContext,
} from "./inline.js";
import { documentStage, whenWidgetsPresented } from "../../state/semantic-state.js";
import { sameFields } from "../../base/snapshot.js";
import { runtimeAtoms } from "../../state/context.js";
import { settlementsWith } from "../../readings/passages.js";
import { alike, draftAnchor, draftsAtom, replyContext } from "../drafts.js";
import { threadKey } from "../../state/thread/model.js";
import {
  hearPlacements,
  placeThreads,
  type PlacementReading,
  type ThreadDraft,
} from "./anchor-placement.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import type { Anchor } from "../../../types/domain.js";
import type { ThreadCommands } from "./thread-card.js";
import type { CompositionSurface } from "./surfaces.js";
import type {
  OpenPrimary,
  PrimaryPresentation,
  createThreadDestinations,
} from "./destination.js";
import type { createReadTracking } from "./read.js";

type PrimaryReader = ReturnType<typeof createPrimaryReader>;
const NO_PARTS: readonly PartOffer[] = Object.freeze([]);
const sameSet = <T>(a: ReadonlySet<T>, b: ReadonlySet<T>) =>
  a.size === b.size && [...a].every((item) => b.has(item));

/** A primary reader's presentation: the outlets its view draws for parts of threads
 *  (`parts`, outlets.js), read through `get`, what it asks of a whole thread
 *  (`PrimaryParts`), how
 *  it opens a thread (`reveal`), and whether it makes room for the agent's answer itself
 *  (`answersAtOnce`). */
export type PresentationSpec = PrimaryParts & {
  parts: (get: AtomRead) => readonly PartOffer[];
  reveal: OpenPrimary;
  answersAtOnce?: boolean;
};
type YieldingPresentationSpec = PresentationSpec & {
  yielded: () => (() => void) | null;
};
export type ThreadPresentationHandle = Readonly<{
  primary: boolean;
  update: (options?: { release?: boolean }) => Promise<void>;
  unregister: () => void;
}>;
export type RegisterChromeThreadPresentation = (
  owner: Element,
  spec: YieldingPresentationSpec,
) => ThreadPresentationHandle;

type PresentationEntry<T extends PresentationSpec = PresentationSpec> = {
  owner: Element;
  spec: T;
  attached: {
    reader: PrimaryReader;
    detach: () => void;
  } | null;
};

export function createThreadPresentation({
  surfaceView,
  anchorPaint,
  anchorControls,
  drawingPaint,
  pageGeometry,
  readDraft,
  activeActionAnchor,
  openThread,
  continueThread,
  returnToPage,
  threadAt,
  travellingTo,
  marginCommitted,
  read,
  onPrimaryChange,
}: {
  surfaceView: ThreadCommands & {
    composition: CompositionSurface & {
      finishPlacement: () => unknown;
    };
  };
  anchorPaint: { paint: (reading: PlacementReading) => unknown };
  anchorControls: {
    render: (reading: PlacementReading) => unknown;
    withholdVisualActions: () => unknown;
  };
  drawingPaint: { paint: () => unknown };
  pageGeometry: { pageShifted: () => unknown };
  readDraft: (get: AtomRead) => ThreadDraft;
  activeActionAnchor: (get: AtomRead) => Anchor | null;
  openThread: ReturnType<typeof createThreadDestinations>["openPageThread"];
  continueThread: Parameters<typeof holdReplyCompositions>[1];
  returnToPage: ReturnType<typeof createThreadDestinations>["returnToPage"];
  threadAt: (node: Element) => string | null;
  travellingTo: (id: string) => boolean;
  marginCommitted: () => unknown;
  read: Pick<ReturnType<typeof createReadTracking>, "begin" | "present" | "abort">;
  onPrimaryChange?: () => void;
}) {
  let primary: (PrimaryPresentation & { parts: PresentationSpec["parts"] }) | null =
    null;

  // The comment box's draft, and the box where it is open, each one value while its
  // parts stand as they were.
  const draftAtom = Atom.make(readDraft).pipe(Atom.withEquality(sameFields));
  const composingAtom = Atom.make(surfaceView.composition.active).pipe(
    Atom.withEquality(sameFields),
  );
  // Which threads, by their ids, and whether the comment box, are about a widget that
  // offers outlets now (outlets.js), which placing them again can move into or out of
  // an outlet.
  const offeredAtom = Atom.make((get) => {
    const offered = (section: string | null | undefined) =>
      section != null && outletsOf(get, section).size > 0;
    const ids = new Set(
      get(threadCollectionAtom)
        .threads.filter((thread) => offered(thread.anchor?.section))
        .map(({ id }) => id),
    );
    return Object.assign(ids, { box: offered(get(composingAtom)?.anchor.section) });
  });
  // Which outlet draws each thread, and the comment box, as placement stands.
  const seatingAtom = Atom.make((get) => ({
    seated: get(seatedThreadsAtom),
    box: composerOutlet(get, get(composingAtom)),
  }));
  // The saved comment drafts, each by its context, the words it is about, which
  // placement places, and its drawing, which the page's ink draws (`drawingPaint`,
  // which still reads the drawings itself as it paints). A reply's or a rewrite's draft
  // is about no place on the page, so one starting or ending, as a reply's first words
  // do, moves nothing here.
  const savedAtom = Atom.make((get) =>
    get(draftsAtom).flatMap((draft) => {
      const anchor = draftAnchor(draft);
      if (!anchor || draft.part !== "comment") return [];
      const drawing = draft.payload?.drawing ?? null;
      return [{ context: draft.context, anchor, drawing }];
    }),
  ).pipe(Atom.withEquality(alike));
  // The replies being written in threads the log has resolved, by their contexts. Only a
  // seat showing a thread resolved reads a reply, to keep the thread open while one
  // stands in it (inline.js, `SeatContext`), so a reply starting or ending in an open
  // thread leaves this as it was and claims no pass.
  const editingAtom = Atom.make((get) => {
    const sessions = get(replySessionsAtom);
    const editing = new Set<string>();
    if (sessions.size)
      for (const thread of get(threadCollectionAtom).threads) {
        const context = replyContext(threadKey(thread));
        if (thread.resolved && sessions.has(context)) editing.add(context);
      }
    return editing as ReadonlySet<string>;
  }).pipe(Atom.withEquality<ReadonlySet<string>>(sameSet));
  // The stage's reading, each field one value the paint draws from, so a reading that
  // leaves every one as it was claims nothing (`documentStage`). A publication claims
  // the region as it moves the threads and the page's phase, which the collection
  // carries, the document shown and the settlements that take words off it, which
  // placement reads, or a part of the surface context (inline.js, `surfaceContext`).
  // Before the page has read the log, an epoch with no thread draws the same line about
  // waiting, and repainting the margin and the anchors to say it again is work done
  // ahead of the first paint the user is waiting on; such epochs leave the collection as
  // it was, so they claim nothing. A thread the user starts in that window is drawn, and
  // so is its removal, the refusal of the last send included. A caller that asks for the
  // reading directly, through `present`, gets it: every phase owes a reading when asked.
  // The replies being written in resolved threads, by which a seat keeps a thread it
  // shows resolved open (`editingAtom`), the comment box's draft, the box where it is open, the
  // bar's target and the saved comment drafts, which placement and the seats read,
  // claim the region as each moves. Of the page's words, placement reads its nodes, a
  // script's change to which it places itself (`changes`, below), and the document
  // presented, which moves only in a pass that presents the whole document and so claims
  // every region already (`presentDocument`).
  const readRegion = (get: AtomRead) => ({
    collection: get(threadCollectionAtom),
    outlets: offeredOutlets(get),
    // The outlets the primary reader's view draws, which it draws parts of threads in.
    parts: primary?.parts(get) ?? NO_PARTS,
    document: get(runtimeAtoms.document),
    settled: settlementsWith(get),
    ...surfaceContext(get),
    editing: get(editingAtom),
    draft: get(draftAtom),
    composing: get(composingAtom),
    actionAnchor: activeActionAnchor(get),
    saved: get(savedAtom),
  });
  type Reading = ReturnType<typeof readRegion>;
  // The outlets offered by the widgets the threads and the comment box are about, so an
  // outlet a widget draws or takes away claims the region (outlets.js). Which of them
  // draws a thread waits on placement, which the paint reads once it has placed.
  function offeredOutlets(get: AtomRead) {
    const sections = new Set<string>();
    for (const thread of get(threadCollectionAtom).threads)
      if (thread.anchor?.section) sections.add(thread.anchor.section);
    const composing = get(composingAtom)?.anchor.section;
    if (composing) sections.add(composing);
    return [...sections].flatMap((section) => [...outletsOf(get, section).values()]);
  }
  const presenter = documentStage({
    region: "thread",
    reading: readRegion,
    paint: (reading, current) => renderReading(reading, current),
  });

  const present = () => presenter.present();
  // A seat in a widget's outlet asks this presenter to draw it again.
  const seatCommands = { ...surfaceView, repaint: present };
  declareOutletSide(surfaceView.composition);
  // Placement places again the threads, or the comment box's anchor, a script's change
  // to the page moved, and tells which after the script; where an outlet is offered for
  // one of them, the outlets are drawn again.
  const layer = hearPlacements("thread presentation", ({ threads, pending }) => {
    const offered = readAtom(offeredAtom);
    if ((pending && offered.box) || [...threads.keys()].some((id) => offered.has(id)))
      void present();
  });

  // Interruption from a superseding claim or disconnect aborts preparation and cancels
  // surface callbacks without touching the primary reader's live DOM; an actual failure
  // cleans up and retains prior seats.
  function renderReading(
    reading: Reading,
    current: () => boolean,
  ): Effect.Effect<void, unknown> {
    const abort = new AbortController();
    const batch = beginThreadSeats();
    const { collection, draft, saved, agent, ready, gestured, editing } = reading;
    const { threads } = collection;
    const context = { agent, ready, gestured, editing };
    let replyHold: ReturnType<typeof holdReplyCompositions> | null = null;
    let repliesContinued = false;

    return Effect.gen(function* () {
      read.begin();
      // Where the user is on a thread, which this pass may take off the surface
      // drawing it (records/thread/focus.js, `holdThreadPlace`).
      const restorePlace = holdThreadPlace(openThread, {
        threadAt,
        travellingTo,
        seated: (id) => Boolean(surfaceFocusTarget(readAtom, id, { part: "thread" })),
      });
      replyHold = holdReplyCompositions(threads, continueThread);
      // Where each thread, the comment box's draft and the saved drafts stand on the
      // page as it is now, which the seats are placed by.
      const placeTargets = () => {
        const anchors = placeThreads({
          threads,
          draft,
          actionAnchor: reading.actionAnchor,
          saved,
        });
        if (anchors) {
          anchorPaint.paint(anchors);
          anchorControls.render(anchors);
        }
        drawingPaint.paint();
        return anchors;
      };
      placeTargets();
      const primaryCandidate = primary?.owner.isConnected
        ? primary.reader.prepare(
            context,
            collection,
            reading.document,
            abort.signal,
            reading.parts,
          )
        : null;

      if (!current()) return;

      // The primary reader draws its words before the seats draw theirs; the widgets of
      // the messages it drew are presented after both (primary-reader.js, `paint`), so a
      // seat showing what the user asked for waits on no widget the reader holds.
      const readerWidgets = primaryCandidate?.current()
        ? yield* Effect.tryPromise({
            try: () => primaryCandidate.paint(),
            catch: (error) => error,
          })
        : [];

      if (!current()) return;
      // Preparation may materialize or retire targets without another publication, so
      // the seats stand where placement puts them once it has.
      placeTargets();
      const { seated, box } = readAtom(seatingAtom);
      seatThreads(collection, seated, box, context, seatCommands);
      commitThreadSeats(batch);
      surfaceView.composition.finishPlacement();
      pageGeometry.pageShifted();
      read.present();
      // Continuity lands the user where the pass left their thread, a margin card
      // included, so it starts once the margin has committed (`marginCommitted`)
      // rather than when the whole pass settles. The margin's claim for what this
      // commit moved lands when this stretch's batch ends, so its commit is read a
      // microtask later. A margin owing no repaint has already committed; one that
      // repaints commits in the pipeline pass that follows. A claim that supersedes this
      // pass before then, a write in its own commit included, ends it there, and the
      // pass that supersedes it holds where the user is as this one left them.
      // Continuity may reveal a route needing this very presenter, and never joins the
      // ticket it is completing. Once the user is placed, a thread the primary held as
      // the last resort goes back to the page where the page now draws its place
      // (records/thread/destination.js, `returnToPage`).
      yield* Effect.promise(() => Promise.resolve().then(marginCommitted));
      repliesContinued = true;
      void replyHold
        .finish(restorePlace)
        .then(returnToPage)
        .catch((error) =>
          getService(LayerClient).reportPageError(error, `Reply continuation failed`),
        );
      yield* Effect.promise(() => whenWidgetsPresented(readerWidgets));
    }).pipe(
      Effect.onError((cause) =>
        Effect.sync(() => {
          abort.abort();
          if (Cause.hasInterruptsOnly(cause)) return;
          if (!current()) return;
          // Placement and control preparation both read visual coordinates. A
          // failure in either invalidates the proxies retained from the previous
          // reading.
          anchorControls.withholdVisualActions();
          read.abort();
          primary?.reader.cancel();
          if (!current()) return;
          retainThreadSeats(batch);
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (!repliesContinued) replyHold?.clearHold();
        }),
      ),
    );
  }

  // One reader is the page's primary at a time (records/thread/destination.js). Leaf's own
  // chrome registers one that yields (`registerChromeThreadPresentation`, which the
  // runtime alone is handed): a reader the page's package registers
  // takes the place while it stands, since the author's presentation outranks Leaf's
  // defaults, and the chrome's returns when it leaves. `primary` says which holds it. The
  // chrome's `yielded`, asked before its reader goes, returns how to hand the reader
  // taking its place the conversation it shows, which runs once the package holds its
  // registration, as that reader may ask it to present.
  // A presentation that makes room for the agent's answer to the user's last turn
  // itself says so (`answersAtOnce`), and its reader draws that answer at once.
  const attachPresentation = (
    owner: Element,
    { parts, wholeThread, held, reveal, answersAtOnce = false }: PresentationSpec,
    onFailure: (() => void) | undefined = undefined,
  ) => {
    if (primary) throw new Error("The page already has a primary Thread presentation");
    const reader = createPrimaryReader(
      owner,
      { ...(wholeThread && { wholeThread }), ...(held && { held }) },
      surfaceView,
      () => present(),
      { answersAtOnce, ...(onFailure ? { onFailure } : {}) },
    );
    const registration = { owner, open: reveal, reader, parts };
    primary = registration;
    void present();
    return {
      reader,
      detach() {
        if (primary !== registration) return;
        primary = null;
        onPrimaryChange?.();
        reader.unregister();
        void present();
      },
    };
  };
  let yielding: PresentationEntry<YieldingPresentationSpec> | null = null;
  let authored: PresentationEntry | null = null;
  const restoreYielding = () => {
    if (yielding && !yielding.attached)
      yielding.attached = attachPresentation(yielding.owner, yielding.spec);
  };
  // A package's reader takes the place from the chrome's.
  const takePlace = (entry: PresentationEntry) => {
    const previous = yielding;
    const displaced = previous?.attached;
    const handOff = previous?.attached ? previous.spec.yielded() : null;
    if (previous?.attached) {
      previous.attached.detach();
      previous.attached = null;
    }
    try {
      entry.attached = attachPresentation(entry.owner, entry.spec, () =>
        nextRender(() => fallBack(entry)),
      );
    } catch (error) {
      if (displaced) restoreYielding();
      throw error;
    }
    authored = entry;
    if (handOff)
      queueMicrotask(() => {
        if (authored === entry) handOff();
      });
  };
  // A package's reader whose pass failed holds nothing: its threads, and the asks in
  // them, would stand in no surface the user can reach, and opening one would ask the
  // failed reader again. So it gives the place back to the chrome's, whose floating
  // panel draws them, until the package asks to draw again (`update`), when it takes
  // the place, and the thread open in the panel, back. It gives way on the next frame,
  // once the failed pass has rejected the `update` that asked for it, unless a later
  // pass of its own has painted by then.
  const fallBack = (entry: PresentationEntry) => {
    if (authored !== entry || !entry.attached?.reader.failed) return;
    entry.attached.detach();
    entry.attached = null;
    restoreYielding();
  };
  const presentThreads = <T extends PresentationSpec>(
    owner: Element,
    spec: T,
    install: (entry: PresentationEntry<T>) => void,
  ): ThreadPresentationHandle => {
    const entry: PresentationEntry<T> = { owner, spec, attached: null };
    install(entry);
    let active = true;
    return Object.freeze({
      get primary() {
        return Boolean(entry.attached);
      },
      update: ({ release = false } = {}) => {
        if (active && authored === entry && !entry.attached) takePlace(entry);
        if (release) entry.attached?.reader.release();
        return present();
      },
      unregister() {
        if (!active) return;
        active = false;
        entry.attached?.detach();
        entry.attached = null;
        const yieldingEntry: PresentationEntry | null = yielding;
        if (yieldingEntry === entry) yielding = null;
        if (authored === entry) {
          authored = null;
          restoreYielding();
        }
      },
    });
  };

  return {
    layer,
    present,
    primaryPresentation: () => primary,
    registerThreadPresentation: (owner: Element, spec: PresentationSpec) =>
      presentThreads(owner, spec, takePlace),
    registerChromeThreadPresentation: (
      owner: Element,
      spec: YieldingPresentationSpec,
    ) =>
      presentThreads(owner, spec, (entry) => {
        if (yielding)
          throw new Error("The page already has a yielding Thread presentation");
        yielding = entry;
        if (!authored) entry.attached = attachPresentation(owner, spec);
      }),
  };
}
