/* Thread presentation across widget outlets, the primary reader and the margin.

   This owner receives records and narrow view capabilities. It never reads delivery,
   assembles protocol events, or imports state application. It is an epoch presenter of
   the primary reader: the publication claims its region, and the pass paints the reader
   once Effect UI has drawn the reading, then has placement place every anchor again,
   since what the reader drew can hold an element an anchor names (anchor-placement.js,
   `placeAgain`). Placement follows the rest of what it places itself, and places it once
   the root has drawn it. Its presentation ticket stands until the widgets of the
   messages that reader drew are presented, which no surface's drawing waits for. Which
   outlet draws each thread is state (outlets.js), and each outlet draws the threads
   placement seats in it (inline.js). The region's reading holds everything of Leaf's the
   paint draws from (`readRegion`), so a change to any of it claims the region, and the
   paint, before and after it waits for preparation, draws from that reading alone. When
   each message was said its drawing follows itself (transcript.js, `SaidTime`). A caller
   that must wait for a paint before it places a thread claims it through `present`.
   The pass paints no other owner's region: what placement decides about a thread
   reaches the margin as readings the margin's paint follows (anchor-placement.js
   `placedAt`, outlets.js `seatedThreadsAtom`). The page's geometry hears every move
   placement makes (`pageShifted`), as the targets it paints and aims at stand where
   placement puts them.
   A user in a thread the pass moves, and the reply they write there, go on where it
   stands, as the reading of where threads are drawn moves them, not this pass
   (records/thread/destination.js, `carry`). */
import { Cause, Effect, Layer } from "/vendor/effect-ui.js";
import { nextRender } from "../../lib/frame-pass.js";
import { threadCollectionAtom } from "./state.js";
import {
  createPrimaryReader,
  readerHoldsAtom,
  type PrimaryParts,
} from "./primary-reader.js";
import { declareOutletSide } from "./surfaces.js";
import type { PartOffer } from "./outlets.js";
import { surfaceContext } from "./inline.js";
import { documentStage, whenWidgetsPresented } from "../../state/semantic-state.js";
import { runtimeAtoms } from "../../state/context.js";
import { authoredScope, pageDocument } from "../../readings/passages.js";
import { inChrome } from "../../base/ui-marks.js";
import { LAYOUT } from "../../lib/widget-events.js";
import { hearPlacements, placeAgain } from "./anchor-placement.js";
import type { AtomRead } from "../../base/state-atom.js";
import type { ThreadCommands } from "./thread-card.js";
import type { CompositionSurface } from "./surfaces.js";
import type { OpenPrimary, PrimaryPresentation } from "./destination.js";

type PrimaryReader = ReturnType<typeof createPrimaryReader>;
const NO_PARTS: readonly PartOffer[] = Object.freeze([]);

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
  pageGeometry,
  onPrimaryChange,
}: {
  surfaceView: ThreadCommands & {
    composition: CompositionSurface;
  };
  pageGeometry: { pageShifted: () => unknown };
  onPrimaryChange?: () => void;
}) {
  let primary: (PrimaryPresentation & { parts: PresentationSpec["parts"] }) | null =
    null;

  // The stage's reading, each field one value the paint draws from, so a reading that
  // leaves every one as it was claims nothing (`documentStage`). A publication claims
  // the region as it moves the threads and the page's phase, which the collection
  // carries, the document shown, whose descriptors say which widgets a message draws,
  // or a part of the surface context (inline.js, `surfaceContext`). Before the page has
  // read the log, an epoch with no thread draws the same line about waiting, and
  // repainting the reader to say it again is work done ahead of the first paint the user
  // is waiting on; such epochs leave the collection as it was, so they claim nothing. A
  // thread the user starts in that window is drawn, and so is its removal, the refusal
  // of the last send included. A caller that asks for the reading directly, through
  // `present`, gets it: every phase owes a reading when asked.
  const readRegion = (get: AtomRead) => ({
    collection: get(threadCollectionAtom),
    // The outlets the primary reader's view draws, which it draws parts of threads in,
    // and what its place holds of each thread (primary-reader.ts, `readerHoldsAtom`).
    parts: primary?.parts(get) ?? NO_PARTS,
    held: get(readerHoldsAtom),
    document: get(runtimeAtoms.document),
    ...surfaceContext(get),
  });
  type Reading = ReturnType<typeof readRegion>;
  const presenter = documentStage({
    region: "thread",
    reading: readRegion,
    paint: (reading, current) => renderReading(reading, current),
  });

  const present = () => presenter.present();
  declareOutletSide(surfaceView.composition);
  // Authored content that says its layout changed (`lf-layout`) asks for a pass: its
  // parts can move or be replaced without a publication, so a primary reader finds the
  // outlets it draws in again, and placement then places what a box opened or closed
  // shows or hides. That is the page, and a message's markup, whose authored document is
  // its body (`authoredScope`) though it stands in the runtime's chrome. The chrome's own
  // scaffolding holds no outlet, so a Threads card opening or closing asks for none.
  const asksForPass = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (inChrome(target) && authoredScope(target) === pageDocument()) return;
    void present();
  };
  const layer = Layer.mergeAll(
    hearPlacements("thread presentation", () => pageGeometry.pageShifted()),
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
    const { collection, agent, ready, gestured } = reading;
    const context = { agent, ready, gestured };

    return Effect.gen(function* () {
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
      // What the reader drew can hold an element an anchor names, and the page may have
      // moved without a publication, as a widget drawing its data does.
      placeAgain();
      pageGeometry.pageShifted();
      yield* Effect.promise(() => whenWidgetsPresented(readerWidgets));
    }).pipe(
      Effect.onError((cause) =>
        Effect.sync(() => {
          abort.abort();
          if (Cause.hasInterruptsOnly(cause)) return;
          if (!current()) return;
          primary?.reader.cancel();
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
          // The chrome's reader returns once the script that took the package's away
          // ends, unless a package's reader has taken the place by then, as one a
          // revision draws in the same commit does: the panel, which the document's
          // root draws in that commit too, never shows a thread for the moment between.
          queueMicrotask(() => {
            if (!authored) restoreYielding();
          });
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
