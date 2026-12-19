/* Compiled from presentation.ts by build/typescript.mjs; edit that file. */ /* The page's primary reader of threads, a package's or the floating panel's, and what a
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
   failure goes to the Mount that asked for it. The floating panel's reader draws no
   parts: its view draws its card of the thread as the document's root draws every
   other surface, so nothing paints it. Which outlet draws each thread is state
   (outlets.js), and each outlet draws the threads placement seats in it (inline.js).
   When each message was said its drawing follows itself (transcript.js, `SaidTime`).
   A user in a thread a move takes elsewhere, and the reply they write there, go on
   where it stands, as the reading of where threads are drawn moves them
   (records/thread/destination.js, `carry`). */
import { nextRender } from "../../lib/frame-pass.js";
import { threadCollectionAtom } from "./state.js";
import {
  createPrimaryReader,
  readerHoldsAtom,

} from "./primary-reader.js";
import { declareOutletSide } from "./surfaces.js";

import { surfaceContext } from "./inline.js";
import { whenWidgetsPresented } from "../../state/semantic-state.js";
import { runtimeAtoms } from "../../state/context.js";
import { placeAgain } from "./anchor-placement.js";







/** A primary reader's presentation: the outlets its view draws for parts of threads
 *  (`parts`, outlets.js), read through `get`, what it is told the reader holds
 *  (`PrimaryParts`), how it opens a thread (`reveal`), which threads it takes by its own
 *  choice, read through `get` (`takes`), where it declines some, as the floating panel
 *  declines a thread about a passage under the cards choice
 *  (records/thread/destination.js), and how its reader asks to paint again (`paint`),
 *  which the Mount that paints it answers, as a part's news or words change. */










/** What a package's reader paints from, read through `get` with `parts`, the outlets
 *  its view draws: each field one value its paint draws from, so a reading that leaves
 *  every one as it was asks for no paint. The threads and the page's phase, which the
 *  collection carries; the outlets; what the reader's places hold of each thread
 *  (primary-reader.ts, `readerHoldsAtom`); the document shown, whose descriptors say
 *  which widgets a message draws; and the surface context (inline.js,
 *  `surfaceContext`). Before the page has read the log, an epoch with no thread draws
 *  the same line about waiting, and such epochs leave the collection as it was. */
export const readerReading = (get          , parts                      ) => ({
  collection: get(threadCollectionAtom),
  parts,
  held: get(readerHoldsAtom),
  document: get(runtimeAtoms.document),
  ...surfaceContext(get),
});































// Paints `reader` from `reading`: prepares it, draws its parts, has placement place
// every anchor again and says the parts have drawn (`drawn`), then waits for the widgets
// of the messages it drew. A newer paint supersedes it, and a failed one cancels the
// reader, which leaves its seats as they stood.
async function paintReader(
  reader               ,
  reading               ,
  drawn            ,
) {
  if (!reader.owner.isConnected) return;
  const { collection, agent, ready, gestured } = reading;
  let candidate                                       = null;
  let widgets                   ;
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
}




 ) {
  let primary                                                                      =
    null;

  declareOutletSide(surfaceView.composition);

  // One reader is the page's primary at a time (records/thread/destination.js). Leaf's own
  // chrome registers one that yields (`registerChromeThreadPresentation`, which the
  // runtime alone is handed): a reader the page's package registers
  // takes the place while it stands, since the author's presentation outranks Leaf's
  // defaults, and the chrome's returns when it leaves. `primary` says which holds it. The
  // chrome's `yielded`, asked before its reader goes, returns how to hand the reader
  // taking its place the conversation it shows, which runs once the package holds its
  // registration, as that reader may ask it to open a thread.
  const attachPresentation = (
    owner         ,
    { parts, held, laidOut, reveal, takes, paint }                  ,
    onFailure                           = undefined,
  ) => {
    if (primary) throw new Error("The page already has a primary Thread presentation");
    const reader = createPrimaryReader(
      owner,
      { ...(held && { held }), ...(laidOut && { laidOut }) },
      surfaceView,
      () => paint?.() ?? Promise.resolve(),
      { ...(onFailure ? { onFailure } : {}) },
    );
    const registration = { owner, open: reveal, reader, parts, takes };
    primary = registration;
    onPrimaryChange?.();
    return {
      reader,
      detach() {
        if (primary !== registration) return;
        primary = null;
        onPrimaryChange?.();
        reader.unregister();
      },
    };
  };
  let yielding                                                     = null;
  let authored                           = null;
  const restoreYielding = () => {
    if (yielding && !yielding.attached)
      yielding.attached = attachPresentation(yielding.owner, yielding.spec);
  };
  // A package's reader takes the place from the chrome's.
  const takePlace = (entry                   ) => {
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
  // A package's reader whose paint failed holds nothing: its threads, and the asks in
  // them, would stand in no surface the user can reach, and opening one would ask the
  // failed reader again. So it gives the place back to the chrome's, whose floating
  // panel draws them, until the package asks to draw again (`update`), when it takes
  // the place, and the thread open in the panel, back. It gives way on the next frame,
  // unless a later paint of its own has drawn by then.
  const fallBack = (entry                   ) => {
    if (authored !== entry || !entry.attached?.reader.failed) return;
    entry.attached.detach();
    entry.attached = null;
    restoreYielding();
  };
  const presentThreads =                             (
    owner         ,
    spec   ,
    install                                       ,
  )                           => {
    const entry                       = { owner, spec, attached: null };
    install(entry);
    let active = true;
    return Object.freeze({
      get primary() {
        return Boolean(entry.attached);
      },
      read: (get          ) => readerReading(get, spec.parts(get)),
      update: ({ release = false } = {}) => {
        if (active && authored === entry && !entry.attached) takePlace(entry);
        if (release) entry.attached?.reader.release();
      },
      paint: (reading               , drawn = () => {}) =>
        active && entry.attached
          ? paintReader(entry.attached.reader, reading, drawn)
          : Promise.resolve(),
      unregister() {
        if (!active) return;
        active = false;
        entry.attached?.detach();
        entry.attached = null;
        const yieldingEntry                           = yielding;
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
    primaryPresentation: () => primary,
    registerThreadPresentation: (owner         , spec                  ) =>
      presentThreads(owner, spec, takePlace),
    registerChromeThreadPresentation: (
      owner         ,
      spec                          ,
    ) =>
      presentThreads(owner, spec, (entry) => {
        if (yielding)
          throw new Error("The page already has a yielding Thread presentation");
        yielding = entry;
        if (!authored) entry.attached = attachPresentation(owner, spec);
      }),
  };
}
