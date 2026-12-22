/* The page's primary reader of threads, a package's or the floating panel's.

   This owner receives records and narrow view capabilities. It never reads delivery,
   assembles protocol events, or imports state application. One reader is the page's
   primary at a time (records/thread/destination.js, `attachPrimary`), and a route asks
   it to open a thread (`reveal`). Each draws its threads in its own view in the
   document's tree, a package's its parts (threads.js, `PrimaryReader`, `ThreadPart`) and
   the floating panel its card of the open thread, so where a route lands in either is
   read from what that view drew (primary-reader.js, `readerAt`), and nothing here
   paints. Which outlet draws each thread is state (outlets.js), and each outlet draws the
   threads placement seats in it (inline.js).
   When each message was said its drawing follows itself (transcript.js, `SaidTime`).
   A user in a thread a move takes elsewhere, and the reply they write there, go on
   where it stands, as the reading of where threads are drawn moves them
   (records/thread/destination.js, `carry`). */
import { readerAt } from "./primary-reader.js";
import { declareOutletSide } from "./surfaces.js";
import type { AtomRead } from "../../base/state-atom.js";
import type { ThreadCommands } from "./thread-card.js";
import type { CompositionSurface } from "./surfaces.js";
import type { OpenPrimary, PrimaryPresentation } from "./destination.js";

/** How a primary reader's presentation opens a thread (`reveal`), and which threads it
 *  takes by its own choice, read through `get` (`takes`), where it declines some, as the
 *  floating panel declines a thread about a passage under the cards choice
 *  (records/thread/destination.js). A package's reader takes every thread it is asked
 *  for. */
export type PresentationSpec = {
  reveal: OpenPrimary;
  takes?: (get: AtomRead, key: string) => boolean;
};
/** The floating panel's presentation (`PresentationSpec`), and, asked as a package's
 *  reader takes its place, how to hand that reader the conversation it shows
 *  (`yielded`). */
type ChromePresentationSpec = PresentationSpec & {
  yielded: () => (() => void) | null;
};

/** The floating panel's registration: whether its reader is the page's primary, and
 *  its end. */
type ChromePresentationHandle = Readonly<{ primary: boolean; unregister: () => void }>;
export type RegisterChromeThreadPresentation = (
  owner: Element,
  spec: ChromePresentationSpec,
) => ChromePresentationHandle;

// A registration, by its view's owner, with how it gives the place up while it holds it.
type Entry<Spec> = {
  owner: Element;
  spec: Spec;
  detach: (() => void) | null;
};

export function createThreadPresentation({
  surfaceView,
  attachPrimary,
}: {
  surfaceView: ThreadCommands & {
    composition: CompositionSurface;
  };
  // Makes a reader the page's primary until what it returns gives the place up, refusing
  // a second while one holds it (records/thread/destination.js, `attachPrimary`).
  attachPrimary: (presentation: PrimaryPresentation) => () => void;
}) {
  declareOutletSide(surfaceView.composition);

  // One reader is the page's primary at a time (records/thread/destination.js). Leaf's own
  // chrome registers one that yields (`registerChromeThreadPresentation`, which the
  // runtime alone is handed): a reader the page's package registers takes the place
  // while it stands, since the author's presentation outranks Leaf's defaults, and the
  // chrome's returns when it leaves, as when the package's widget fails and its failure
  // view takes its place. `primary` says which holds it. The chrome's `yielded`, asked
  // before its reader goes, returns how to hand the reader taking its place the
  // conversation it shows, which runs once the package holds its registration, as that
  // reader may ask it to open a thread.
  // The view under `owner` becomes the primary, opening threads as `spec` says, until
  // what this returns gives the place up.
  const attach = (owner: Element, { reveal, takes }: PresentationSpec) =>
    attachPrimary({ owner, open: reveal, reader: readerAt(owner), takes });
  let chrome: Entry<ChromePresentationSpec> | null = null;
  let authored: Entry<PresentationSpec> | null = null;
  const restoreChrome = () => {
    if (chrome && !chrome.detach) chrome.detach = attach(chrome.owner, chrome.spec);
  };

  return {
    /** Makes the package's view under `owner` the page's primary reader, taking the
     *  place from the chrome's, until the returned end. */
    registerThreadPresentation: (owner: Element, spec: PresentationSpec) => {
      const displaced = chrome?.detach ? chrome : null;
      const handOff = displaced ? displaced.spec.yielded() : null;
      if (displaced) {
        displaced.detach?.();
        displaced.detach = null;
      }
      const entry: Entry<PresentationSpec> = { owner, spec, detach: null };
      try {
        entry.detach = attach(owner, spec);
      } catch (error) {
        if (displaced) restoreChrome();
        throw error;
      }
      authored = entry;
      if (handOff)
        queueMicrotask(() => {
          if (authored === entry) handOff();
        });
      return () => {
        if (!entry.detach) return;
        entry.detach();
        entry.detach = null;
        if (authored !== entry) return;
        authored = null;
        // The chrome's reader returns once the script that took the package's away
        // ends, unless a package's reader has taken the place by then, as one a
        // revision draws in the same commit does: the panel, which the document's
        // root draws in that commit too, never shows a thread for the moment between.
        queueMicrotask(() => {
          if (!authored) restoreChrome();
        });
      };
    },
    registerChromeThreadPresentation: (
      owner: Element,
      spec: ChromePresentationSpec,
    ): ChromePresentationHandle => {
      if (chrome)
        throw new Error("The page already has a yielding Thread presentation");
      const entry: Entry<ChromePresentationSpec> = { owner, spec, detach: null };
      chrome = entry;
      if (!authored) restoreChrome();
      return Object.freeze({
        get primary() {
          return Boolean(entry.detach);
        },
        unregister() {
          entry.detach?.();
          entry.detach = null;
          if (chrome === entry) chrome = null;
        },
      });
    },
  };
}
