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
   this renderer to finish. Its failures reach the page's existing asynchronous error
   channel.

   A reply the user is writing (records/editor-sessions.js, `engaged`) whose box this
   pass takes away, or whose surface let its thread go on before it (replies.js,
   `release`), continues where the thread stands once the pass has drawn it
   (`holdReplies`): its words, caret and history go on in the box drawn there, which
   takes up its editing session, and a user who was in the box goes on in it, unless they
   have acted since. A reply whose box the user put away, as with a closed margin card,
   waits for the next surface on its thread instead, and a thread gone ends its reply. */
import { Atom, Cause, Effect, Layer } from "/vendor/effect-ui.js";
import { nextRender } from "../../lib/frame-pass.js";
import { LayerClient } from "../../transport/layer-client.js";
import { getService } from "../../base/document-context.js";
import { threadCollectionAtom } from "./state.js";
import { holdThreadPlace } from "./focus.js";
import { activeDraftRecord, isReply, replyContext } from "../drafts.js";
import { EditorSessions, engagedAtom } from "../editor-sessions.js";
import { focusDestination } from "../../dom/focus.js";
import { drawn } from "../../dom/focus-targets.js";
import {
  type UserIntent,
  restrictUserIntent,
  retainUserIntent,
} from "../../dom/user-intent.js";
import { threadKey } from "../../state/thread/model.js";
import { SAY_ROW } from "./selectors.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import {
  createPrimaryReader,
  readerHoldsAtom,
  type PrimaryParts,
} from "./primary-reader.js";
import { declareOutletSide, surfaceFocusTarget } from "./surfaces.js";
import { outletsOf, type PartOffer } from "./outlets.js";
import { surfaceContext } from "./inline.js";
import { documentStage, whenWidgetsPresented } from "../../state/semantic-state.js";
import { sameFields } from "../../base/snapshot.js";
import { runtimeAtoms } from "../../state/context.js";
import {
  authoredScope,
  pageDocument,
  settlementsWith,
} from "../../readings/passages.js";
import { inChrome } from "../../base/ui-marks.js";
import { LAYOUT } from "../../lib/widget-events.js";
import { alike, draftAnchor, draftsAtom } from "../drafts.js";
import { hearPlacements, placeThreads, type ThreadDraft } from "./anchor-placement.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import type { ThreadCommands, ThreadRecord } from "./thread-card.js";
import type { CompositionSurface } from "./surfaces.js";
import type {
  OpenPrimary,
  PrimaryPresentation,
  createThreadDestinations,
} from "./destination.js";
import type { createReadTracking } from "./read.js";

type PrimaryReader = ReturnType<typeof createPrimaryReader>;
const NO_PARTS: readonly PartOffer[] = Object.freeze([]);

// The replies a pass continues now, which a pass its continuation starts leaves to it.
const continuing = new Set<string>();
// Read before the pass: each reply the user is writing in a thread the reading holds
// (the header), with the user's intent, which a newer act of theirs, the writing
// ending or another generation of the draft supersedes. The pass keeps each one's
// editing session, and its dictation with it, from one box to the next (`clearHold`).
// The step it returns runs once the pass has drawn every surface (`finish`), after
// `restore`, which lands a user on a thread the pass took from under them (focus.js,
// `holdThreadPlace`), and may itself reveal a route that starts another pass.
function holdReplies(
  threads: readonly ThreadRecord[],
  realize: (id: string, intent: UserIntent) => Promise<Element | null>,
) {
  const sessions = getService(EditorSessions);
  const current = new Map(
    threads.map((thread) => [replyContext(threadKey(thread)), thread]),
  );
  const retained: {
    context: string;
    field: Element;
    released: boolean;
    id: string;
    intent: UserIntent;
  }[] = [];
  const retired: string[] = [];
  const holds: (() => void)[] = [];
  for (const context of readAtom(engagedAtom)) {
    if (!isReply(context)) continue;
    const thread = current.get(context);
    if (!thread) {
      retired.push(context);
      continue;
    }
    const field = sessions.field(context);
    const released = sessions.released(context);
    if (!field || (!field.isConnected && !released)) continue;
    const attempt = activeDraftRecord(context)?.attempt;
    const intent = restrictUserIntent(
      retainUserIntent(),
      () =>
        sessions.engaged(context) && activeDraftRecord(context)?.attempt === attempt,
    );
    retained.push({ context, field, released, id: thread.id, intent });
    holds.push(sessions.keep(context));
  }
  const clearHold = () => {
    for (const release of holds.splice(0)) release();
  };
  const finish = async (restore: (() => unknown) | null | undefined) => {
    for (const context of retired)
      if (sessions.engaged(context)) {
        sessions.end(context);
        sessions.cancelDictation(context);
      }
    const displaced = retained.filter(
      ({ context, field, intent }) =>
        !field.isConnected && !continuing.has(context) && intent(),
    );
    // Focus restoration can itself reveal a route and start another pass. Claim the
    // whole continuation before that wait, not just what follows it.
    for (const { context } of displaced) continuing.add(context);
    try {
      await restore?.();
      for (const { context, released, id, intent } of displaced) {
        if (!intent()) continue;
        const destination = await realize(id, intent);
        // Native Tab may move the current location while this route paints. The
        // session still holds its caret; only focus and scroll need the intent.
        if (!intent.available()) continue;
        const row = closestAcross(destination, SAY_ROW);
        const replacement = row
          ? row.querySelector<HTMLElement>(TEXT_FIELD)
          : (destination?.querySelector<HTMLElement>(`${SAY_ROW} ${TEXT_FIELD}`) ??
            null);
        if (!replacement || !drawn(replacement)) continue;
        // A user writing in a box their thread left goes on writing where it stands
        // now, even where the surface that let it go put them elsewhere meanwhile.
        if (released && sessions.userIn(context))
          intent.handoff(() => focusDestination(replacement, "move"));
      }
    } finally {
      for (const { context } of displaced) continuing.delete(context);
      clearHold();
    }
  };
  return { finish, clearHold };
}

/** A primary reader's presentation: the outlets its view draws for parts of threads
 *  (`parts`, outlets.js), read through `get`, what it is told the reader holds
 *  (`PrimaryParts`), how it opens a thread (`reveal`), and which threads it takes by its
 *  own choice, read through `get` (`takes`), where it declines some, as the floating
 *  panel declines a thread about a passage under the cards choice
 *  (records/thread/destination.js). */
export type PresentationSpec = PrimaryParts & {
  parts: (get: AtomRead) => readonly PartOffer[];
  reveal: OpenPrimary;
  takes?: (get: AtomRead, key: string) => boolean;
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
  drawingPaint,
  pageGeometry,
  readDraft,
  openThread,
  continueThread,
  threadAt,
  travellingTo,
  marginCommitted,
  read,
  onPrimaryChange,
}: {
  surfaceView: ThreadCommands & {
    composition: CompositionSurface;
  };
  drawingPaint: { paint: () => unknown };
  pageGeometry: { pageShifted: () => unknown };
  readDraft: (get: AtomRead) => ThreadDraft;
  openThread: ReturnType<typeof createThreadDestinations>["openPageThread"];
  continueThread: (id: string, intent: UserIntent) => Promise<Element | null>;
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
  // The comment box's draft, the box where it is open and the saved comment drafts,
  // which placement reads, claim the region as each moves. Of the page's words, placement reads its nodes, a
  // script's change to which it places itself (`changes`, below), and the document
  // presented, which moves only in a pass that presents the whole document and so claims
  // every region already (`presentDocument`).
  const readRegion = (get: AtomRead) => ({
    collection: get(threadCollectionAtom),
    outlets: offeredOutlets(get),
    // The outlets the primary reader's view draws, which it draws parts of threads in,
    // and what its place holds of each thread (primary-reader.ts, `readerHoldsAtom`).
    parts: primary?.parts(get) ?? NO_PARTS,
    held: get(readerHoldsAtom),
    document: get(runtimeAtoms.document),
    settled: settlementsWith(get),
    ...surfaceContext(get),
    draft: get(draftAtom),
    composing: get(composingAtom),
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
  declareOutletSide(surfaceView.composition);
  // Placement places again the threads, or the comment box's anchor, a script's change
  // to the page moved, and tells which after the script; where an outlet is offered for
  // one of them, the outlets are drawn again.
  // Authored content that says its layout changed (`lf-layout`) asks for a pass: its
  // parts can move or be replaced without a publication, and a pass asks a widget that
  // seats threads for its outlets again. That is the page, and a message's markup, whose
  // authored document is its body (`authoredScope`) though it stands in the runtime's
  // chrome. The chrome's own scaffolding holds no outlet, so a Threads card opening or
  // closing asks for none.
  const asksForPass = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (inChrome(target) && authoredScope(target) === pageDocument()) return;
    void present();
  };
  const layer = Layer.mergeAll(
    hearPlacements("thread presentation", ({ threads, pending }) => {
      const offered = readAtom(offeredAtom);
      if ((pending && offered.box) || [...threads.keys()].some((id) => offered.has(id)))
        void present();
    }),
    Layer.effectDiscard(
      Effect.acquireRelease(
        Effect.sync(() => document.addEventListener(LAYOUT, asksForPass)),
        () => Effect.sync(() => document.removeEventListener(LAYOUT, asksForPass)),
      ),
    ),
  );

  // Interruption from a superseding claim or disconnect aborts preparation and cancels
  // surface callbacks without touching the primary reader's live DOM; an actual failure
  // cleans up and retains prior seats.
  function renderReading(
    reading: Reading,
    current: () => boolean,
  ): Effect.Effect<void, unknown> {
    const abort = new AbortController();
    const { collection, draft, saved, agent, ready, gestured } = reading;
    const { threads } = collection;
    const context = { agent, ready, gestured };
    let replyHold: ReturnType<typeof holdReplies> | null = null;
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
      replyHold = holdReplies(threads, continueThread);
      // Where each thread, the comment box's draft and the saved drafts stand on the
      // page as it is now, which the seats are placed by.
      const placeTargets = () => {
        placeThreads({ threads, draft, saved });
        drawingPaint.paint();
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
      // Preparation may materialize or retire targets without another publication;
      // each outlet draws the threads placement seats in it (inline.js), and the comment
      // box where its seat names it (annotations/composing/comment-bar.js).
      placeTargets();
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
      // ticket it is completing.
      yield* Effect.promise(() => Promise.resolve().then(marginCommitted));
      repliesContinued = true;
      void replyHold
        .finish(restorePlace)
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
          read.abort();
          primary?.reader.cancel();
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
  const attachPresentation = (
    owner: Element,
    { parts, held, reveal, takes }: PresentationSpec,
    onFailure: (() => void) | undefined = undefined,
  ) => {
    if (primary) throw new Error("The page already has a primary Thread presentation");
    const reader = createPrimaryReader(
      owner,
      { ...(held && { held }) },
      surfaceView,
      () => present(),
      { ...(onFailure ? { onFailure } : {}) },
    );
    const registration = { owner, open: reveal, reader, parts, takes };
    primary = registration;
    onPrimaryChange?.();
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
