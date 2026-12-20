/* The page's primary reader of threads, a package's or the floating panel's, and what a
   package's reader paints from.

   This owner receives records and narrow view capabilities. It never reads delivery,
   assembles protocol events, or imports state application. One reader is the page's
   primary at a time (records/thread/destination.js), and a route asks it to open a
   thread (`reveal`). A package's reader paints its parts of threads in the Mount that
   draws its outlets (threads.js, `PrimaryReader`), from the reading below
   (`readerReading`), through its registration's `paint`: the reader draws its parts,
   then has placement place every anchor again, since what it drew can hold an element
   an anchor names (anchor-placement.js, `placeAgain`), and its paint ends once the
   widgets of the messages it drew have presented, which no surface's drawing waits
   for. A paint that fails cancels the reader, which says so (`onFailure`), and the
   failure goes to the Mount that asked for it. The floating panel's view draws its card
   of each thread as the document's root draws every other surface, so its reader only
   finds those cards (primary-reader.js, `cardReader`), and nothing paints it. Which
   outlet draws each thread is state (outlets.js), and each outlet draws the threads
   placement seats in it (inline.js).
   When each message was said its drawing follows itself (transcript.js, `SaidTime`).
   A user in a thread a move takes elsewhere, and the reply they write there, go on
   where it stands, as the reading of where threads are drawn moves them
   (records/thread/destination.js, `carry`). */
import { nextRender } from "../../lib/frame-pass.js";
import { threadCollectionAtom } from "./state.js";
import {
  cardReader,
  createPrimaryReader,
  readerHoldsAtom,
  type PrimaryParts,
  type ReaderDestinations,
} from "./primary-reader.js";
import { declareOutletSide } from "./surfaces.js";
import type { PartOffer } from "./outlets.js";
import { surfaceContext } from "./inline.js";
import { whenWidgetsPresented } from "../../state/semantic-state.js";
import { runtimeAtoms } from "../../state/context.js";
import { placeAgain } from "./anchor-placement.js";
import type { AtomRead } from "../../base/state-atom.js";
import type { ThreadCommands } from "./thread-card.js";
import type { CompositionSurface } from "./surfaces.js";
import type { OpenPrimary, PrimaryPresentation } from "./destination.js";

type PrimaryReader = ReturnType<typeof createPrimaryReader>;

/** How a primary reader's presentation opens a thread (`reveal`), and which threads it
 *  takes by its own choice, read through `get` (`takes`), where it declines some, as the
 *  floating panel declines a thread about a passage under the cards choice
 *  (records/thread/destination.js). */
type Opens = {
  reveal: OpenPrimary;
  takes?: (get: AtomRead, key: string) => boolean;
};
/** A package's presentation: how it opens threads (`Opens`), the outlets its view draws
 *  for parts of threads (`parts`, outlets.js), read through `get`, what it is told the
 *  reader holds (`PrimaryParts`), and how its reader asks to paint again (`paint`),
 *  which the Mount that paints it answers, as a part's news or words change. */
export type PresentationSpec = PrimaryParts &
  Opens & {
    parts: (get: AtomRead) => readonly PartOffer[];
    paint?: () => Promise<unknown>;
  };
/** The floating panel's presentation, whose view draws its card of each thread itself:
 *  how it opens threads (`Opens`), and, asked as a package's reader takes its place, how
 *  to hand that reader the conversation it shows (`yielded`). */
type ChromePresentationSpec = Opens & {
  yielded: () => (() => void) | null;
};

/** What a package's reader paints from, read through `get` with `parts`, the outlets
 *  its view draws: each field one value its paint draws from, so a reading that leaves
 *  every one as it was asks for no paint. The threads and the page's phase, which the
 *  collection carries; the outlets; what the reader's places hold of each thread
 *  (primary-reader.ts, `readerHoldsAtom`); the document shown, whose descriptors say
 *  which widgets a message draws; and the surface context (inline.js,
 *  `surfaceContext`). Before the page has read the log, an epoch with no thread draws
 *  the same line about waiting, and such epochs leave the collection as it was. */
const readerReading = (get: AtomRead, parts: readonly PartOffer[]) => ({
  collection: get(threadCollectionAtom),
  parts,
  held: get(readerHoldsAtom),
  document: get(runtimeAtoms.document),
  ...surfaceContext(get),
});
export type ReaderReading = ReturnType<typeof readerReading>;

export type ThreadPresentationHandle = Readonly<{
  primary: boolean;
  /** The registration's reading, read through `get` (`readerReading`), with the outlets
   *  its spec offers (`parts`). */
  read: (get: AtomRead) => ReaderReading;
  /** Takes back the place a reader whose paint failed gave up, and shows what its
   *  places hold where `release`. */
  update: (options?: { release?: boolean }) => void;
  /** Paints the registration's reader from `reading`, where it holds the primary's place:
   *  calls `drawn` once its parts have drawn, and resolves once their widgets have
   *  presented, rejecting with its paint's failure. A paint drawn before the view has
   *  laid out the threads it was given (`laidOut`) is followed by the one after it has. */
  paint: (reading: ReaderReading, drawn?: () => void) => Promise<void>;
  unregister: () => void;
}>;
/** The floating panel's registration: whether its reader is the page's primary, and
 *  its end. */
type ChromePresentationHandle = Readonly<{ primary: boolean; unregister: () => void }>;
export type RegisterChromeThreadPresentation = (
  owner: Element,
  spec: ChromePresentationSpec,
) => ChromePresentationHandle;

// A package's registration, with its reader while it holds the primary's place.
type PackageEntry = {
  owner: Element;
  spec: PresentationSpec;
  attached: { reader: PrimaryReader; detach: () => void } | null;
};
// The floating panel's registration, with how it gives the place up while it holds it.
type ChromeEntry = {
  spec: ChromePresentationSpec;
  reader: ReaderDestinations;
  detach: (() => void) | null;
};

// Paints `reader` from `reading`: prepares it, draws its parts, has placement place
// every anchor again and says the parts have drawn (`drawn`), then waits for the widgets
// of the messages it drew. A newer paint supersedes it, and a failed one cancels the
// reader, which leaves its seats as they stood.
async function paintReader(
  reader: PrimaryReader,
  reading: ReaderReading,
  drawn: () => void,
) {
  if (!reader.owner.isConnected) return;
  const { collection, agent, ready, gestured } = reading;
  let candidate: ReturnType<PrimaryReader["prepare"]> = null;
  let widgets: readonly string[];
  try {
    candidate = reader.prepare(
      { agent, ready, gestured },
      collection,
      reading.document,
      reading.parts,
    );
    if (!candidate?.current()) return;
    widgets = await candidate.paint();
  } catch (error) {
    if (!candidate || candidate.current()) reader.cancel();
    throw error;
  }
  if (!candidate.current()) return;
  placeAgain();
  drawn();
  await whenWidgetsPresented(widgets);
}

export function createThreadPresentation({
  surfaceView,
  onPrimaryChange,
}: {
  surfaceView: ThreadCommands & {
    composition: CompositionSurface;
  };
  onPrimaryChange?: () => void;
}) {
  let primary: PrimaryPresentation | null = null;

  declareOutletSide(surfaceView.composition);

  // One reader is the page's primary at a time (records/thread/destination.js). Leaf's own
  // chrome registers one that yields (`registerChromeThreadPresentation`, which the
  // runtime alone is handed): a reader the page's package registers
  // takes the place while it stands, since the author's presentation outranks Leaf's
  // defaults, and the chrome's returns when it leaves. `primary` says which holds it. The
  // chrome's `yielded`, asked before its reader goes, returns how to hand the reader
  // taking its place the conversation it shows, which runs once the package holds its
  // registration, as that reader may ask it to open a thread.
  // `reader` becomes the primary, opening threads as `opens` says, until what this
  // returns gives the place up.
  const attach = (reader: ReaderDestinations, { reveal, takes }: Opens) => {
    const registration = { owner: reader.owner, open: reveal, reader, takes };
    primary = registration;
    onPrimaryChange?.();
    return () => {
      if (primary !== registration) return;
      primary = null;
      onPrimaryChange?.();
    };
  };
  // A package's reader, which draws parts in the outlets its view offers, and gives its
  // place back where its paint fails (`fallBack`).
  const attachPackage = (entry: PackageEntry) => {
    if (primary) throw new Error("The page already has a primary Thread presentation");
    const { held, laidOut, paint } = entry.spec;
    const reader = createPrimaryReader(
      entry.owner,
      { ...(held && { held }), ...(laidOut && { laidOut }) },
      surfaceView,
      () => paint?.() ?? Promise.resolve(),
      { onFailure: () => nextRender(() => fallBack(entry)) },
    );
    const release = attach(reader, entry.spec);
    return {
      reader,
      detach: () => {
        release();
        reader.unregister();
      },
    };
  };
  let chrome: ChromeEntry | null = null;
  let authored: PackageEntry | null = null;
  const restoreChrome = () => {
    if (chrome && !chrome.detach) chrome.detach = attach(chrome.reader, chrome.spec);
  };
  // A package's reader takes the place from the chrome's.
  const takePlace = (entry: PackageEntry) => {
    const displaced = chrome?.detach ? chrome : null;
    const handOff = displaced ? displaced.spec.yielded() : null;
    if (displaced) {
      displaced.detach?.();
      displaced.detach = null;
    }
    try {
      entry.attached = attachPackage(entry);
    } catch (error) {
      if (displaced) restoreChrome();
      throw error;
    }
    authored = entry;
    if (handOff)
      queueMicrotask(() => {
        if (authored === entry) handOff();
      });
  };
  // A package's reader whose paint failed holds nothing: its threads, and the asks in
  // them, would stand in no surface the user can reach, and opening one would ask the
  // failed reader again. So it gives the place back to the chrome's, whose floating
  // panel draws them, until the package asks to draw again (`update`), when it takes
  // the place, and the thread open in the panel, back. It gives way on the next frame,
  // unless a later paint of its own has drawn by then.
  const fallBack = (entry: PackageEntry) => {
    if (authored !== entry || !entry.attached?.reader.failed) return;
    entry.attached.detach();
    entry.attached = null;
    restoreChrome();
  };

  return {
    primaryPresentation: () => primary,
    registerThreadPresentation: (
      owner: Element,
      spec: PresentationSpec,
    ): ThreadPresentationHandle => {
      const entry: PackageEntry = { owner, spec, attached: null };
      takePlace(entry);
      let active = true;
      return Object.freeze({
        get primary() {
          return Boolean(entry.attached);
        },
        read: (get: AtomRead) => readerReading(get, spec.parts(get)),
        update: ({ release = false } = {}) => {
          if (active && authored === entry && !entry.attached) takePlace(entry);
          if (release) entry.attached?.reader.release();
        },
        paint: (reading: ReaderReading, drawn = () => {}) =>
          active && entry.attached
            ? paintReader(entry.attached.reader, reading, drawn)
            : Promise.resolve(),
        unregister() {
          if (!active) return;
          active = false;
          entry.attached?.detach();
          entry.attached = null;
          if (authored !== entry) return;
          authored = null;
          // The chrome's reader returns once the script that took the package's away
          // ends, unless a package's reader has taken the place by then, as one a
          // revision draws in the same commit does: the panel, which the document's
          // root draws in that commit too, never shows a thread for the moment between.
          queueMicrotask(() => {
            if (!authored) restoreChrome();
          });
        },
      });
    },
    registerChromeThreadPresentation: (
      owner: Element,
      spec: ChromePresentationSpec,
    ): ChromePresentationHandle => {
      if (chrome)
        throw new Error("The page already has a yielding Thread presentation");
      const entry: ChromeEntry = { spec, reader: cardReader(owner), detach: null };
      chrome = entry;
      if (!authored) restoreChrome();
      let active = true;
      return Object.freeze({
        get primary() {
          return Boolean(entry.detach);
        },
        unregister() {
          if (!active) return;
          active = false;
          entry.detach?.();
          entry.detach = null;
          if (chrome === entry) chrome = null;
        },
      });
    },
  };
}
