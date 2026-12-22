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
import { Atom } from "/vendor/effect-ui.js";
import { createStateAtom } from "../../base/state-atom.js";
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
/** The floating panel's registration: whether its reader is the page's primary, and
 *  its end. */
type ChromePresentationHandle = Readonly<{ primary: boolean; unregister: () => void }>;
export type RegisterChromeThreadPresentation = (
  owner: Element,
  spec: PresentationSpec,
) => ChromePresentationHandle;

// A registration, by its view's owner, with how it gives the place up while it holds it,
// a record of the registration's life.
type Entry = {
  owner: Element;
  spec: PresentationSpec;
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
  // view takes its place. `primary` says which holds it. The thread the chrome's showed
  // goes to the reader taking its place as the opening's passive moves carry it
  // (features/thread-routes.js, `carry`).
  // The view under `owner` becomes the primary, opening threads as `spec` says, until
  // what this returns gives the place up.
  const attach = (owner: Element, { reveal, takes }: PresentationSpec) =>
    attachPrimary({ owner, open: reveal, reader: readerAt(owner), takes });
  // The registrations: the chrome's, and the package's that holds the place over it.
  const chrome = createStateAtom<Entry | null>(null);
  const authored = createStateAtom<Entry | null>(null);
  const restoreChrome = () => {
    const entry = chrome.peek();
    if (entry && !entry.detach) entry.detach = attach(entry.owner, entry.spec);
  };

  return {
    /** Makes the package's view under `owner` the page's primary reader, taking the
     *  place from the chrome's, until the returned end. The chrome's lets go and the
     *  package's takes the place in one commit, so the opening never reads no primary
     *  between them and carries the thread the chrome's showed to the package's
     *  (features/thread-routes.js, `leafMove`). */
    registerThreadPresentation: (owner: Element, spec: PresentationSpec) => {
      const entry: Entry = { owner, spec, detach: null };
      Atom.batch(() => {
        const held = chrome.peek();
        const displaced = held?.detach ? held : null;
        if (displaced) {
          displaced.detach?.();
          displaced.detach = null;
        }
        try {
          entry.detach = attach(owner, spec);
        } catch (error) {
          if (displaced) restoreChrome();
          throw error;
        }
        authored.set(entry);
      });
      return () => {
        if (!entry.detach) return;
        entry.detach();
        entry.detach = null;
        if (authored.peek() !== entry) return;
        authored.set(null);
        // The chrome's reader returns once the script that took the package's away
        // ends, unless a package's reader has taken the place by then, as one a
        // revision draws in the same commit does: the panel, which the document's
        // root draws in that commit too, never shows a thread for the moment between.
        queueMicrotask(() => {
          if (!authored.peek()) restoreChrome();
        });
      };
    },
    registerChromeThreadPresentation: (
      owner: Element,
      spec: PresentationSpec,
    ): ChromePresentationHandle => {
      if (chrome.peek())
        throw new Error("The page already has a yielding Thread presentation");
      const entry: Entry = { owner, spec, detach: null };
      chrome.set(entry);
      if (!authored.peek()) restoreChrome();
      return Object.freeze({
        get primary() {
          return Boolean(entry.detach);
        },
        unregister() {
          entry.detach?.();
          entry.detach = null;
          if (chrome.peek() === entry) chrome.set(null);
        },
      });
    },
  };
}
