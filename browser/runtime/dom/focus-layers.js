/* Compiled from focus-layers.ts by build/typescript.mjs; edit that file. */ /* Closing a layer and handing the user back (`openLayer`, `openerOf`, `closeLayer`,
   `layerLanding`, `handBack`), and landing the user in the document's reading block
   (`declareReading`, `releaseFocus`, `declareRelease`, `release`, `onLetGo`, `letGo`,
   `onLanding`, `landAtReading`).

   A layer waiting one frame for its return target releases a hidden focused control
   immediately; a newer input owns the page and cancels that pending return. */
import { nextRender } from "../lib/frame-pass.js";
import {
  deepFocus,
  drawn,
  focusElement,
  nativeFocusTarget,
  placeable,

} from "./focus-targets.js";
import { inputCount } from "./user-inputs.js";
import {
  focusDestination,
  focused,
  getPlacements,
  publishReadingLanding,
  publishReturn,
  withoutFocusEvents,
  withoutFocusIn,
} from "./focus.js";
import { readAtom } from "../base/state-atom.js";

// Where a layer hands the user back when it closes: the control they had focused as it
// opened, or the one its opener names, as a menu row's door. Recorded once at the opening
// (`openLayer`) and read by the close (`openerOf`), so no layer keeps its own record.
// The body is nowhere, so a layer opened from it hands back nothing and lets go.
const openers = new WeakMap                        ();
export function openLayer(layer        , opener                 = focused(readAtom)) {
  openers.set(layer, opener && opener !== document.body ? opener : null);
}
export const openerOf = (layer        ) => openers.get(layer) ?? null;

// Closing a layer the user may be in and handing them on, as one act. `close` hides
// the layer and places nothing itself; whatever focus does while it runs, the platform's
// own hand-back as a dialog or popover closes included, reaches no reader of where the
// user is and is no placement. `land`, where the closer names one, then puts the
// user where the close takes them: `handBack(...)`, `letGo`, a route; that placement is
// heard and counted as any is. Where `land` names none and the close left the user on
// another node, as a platform hand-back does, readers hear it once as a `return`, which
// is the layer's own and no newer word to a hold. One the close hid them under and no
// landing put right is a drop, as any is.
//
// A close inside another, as the card closing inside the close a press on a margin
// control makes, is part of that act: it lands nobody and tells nobody. The outer
// close's landing takes the user on, or where it names none, the first inner landing
// does. A layer a view draws closes by its draw instead, and lands the user from the
// update that closed it (records/dialog-opening.js, `handOn`).
let closing = 0;
let deferredLanding                         = null;
let landingLayer = false;
// A landing a closer builds away from its `closeLayer` call, as a surface's landing on
// an entry, which several closes share. It runs only as a close's landing: called at any
// other time it would be a layer return beside the close, which readers hear as a
// second move and holds read as a newer word, so it throws. Lint lets `handBack` stand
// only in a close's `land` argument or in a function this wraps (`layer-returns`).
export function layerLanding                        (
  land                   ,
)                    {
  return (...args) => {
    if (!landingLayer)
      throw new Error("A layer's landing runs only as the layer closes");
    return land(...args);
  };
}
export function closeLayer(
  close               ,
  land                                 = null,
) {
  closing += 1;
  let deferred = null;
  // A close inside a landing is no landing of its own while it hides.
  const landingAround = landingLayer;
  landingLayer = false;
  try {
    try {
      withoutFocusIn(close);
    } finally {
      landingLayer = landingAround;
      closing -= 1;
      // The outermost close takes what an inner one deferred, whether or not it threw,
      // so no landing outlives the act it belonged to.
      if (!closing) [deferred, deferredLanding] = [deferredLanding, null];
    }
    if (closing) {
      if (land) deferredLanding ??= land;
      return;
    }
    const landing = land || deferred;
    if (landing) {
      const outer = landingLayer;
      landingLayer = true;
      try {
        landing();
      } finally {
        landingLayer = outer;
      }
    }
  } finally {
    // A close or a landing that throws has still left the user somewhere.
    if (!closing) publishReturn(deepFocus());
  }
}

// Landing the user in the document. One act at both ends of the ladder, and for every
// step that would otherwise leave them on Leaf's own apparatus, because being on an
// item out on the page and being on a panel button are the same state — the user
// holding something — reached from either side of the chrome. What those rungs do not
// share is the word, and neither word is the other's: leaving the chrome names where the
// user lands, since that is the whole of what the rung is for, and letting go of an obligation
// names the act, since they were on the page all along.
//
// Where they land is beside what they let go of, while they see it, since that is what
// they were reading; otherwise the block they are reading in the page region they last
// acted in (readings/reading-regions.js, `pageReadingRegion`), which is a reading of that region's
// current scroll rather than a place remembered from before the press: a surface closing
// moves the page under them, and what they can see when it has gone is the answer. Only
// the region is remembered, so no revision, repaint or reflow can strand the block.
//
// Focus and then blur, which is the pair and not either half. The focus moves the
// browser's sequential focus navigation starting point to the block, so the user's next
// Tab carries on from what they are reading rather than from the top of the document,
// which is where `document.body.focus()` puts it. The blur hands Space, PageDown, arrows,
// Home and End back to the page's own scroll box, which a focused block would keep.
//
// `releaseFocus` is the other half of the pair and the top of the document is the point of
// it: a page that has just arrived is not a page anybody has read yet, so its first Tab
// belongs at its first control rather than part-way through the prose that happens to be on
// screen. It is also the fallback here, for a page whose view holds nothing to land on,
// such as a run of figures, where the honest answer is that the user has no reading
// position for the browser to continue from. A region in that state still has one: the
// declared reading lands on its body (readings/reading-place.js, `landingPlace`).
let readingBlock                                                = () => null;
export function declareReading(read                     ) {
  readingBlock = read;
}
//
// It is the same pair on the body, which carries no tab stop of its own. A permanent
// `tabindex` on body was once how the let-go worked on a page too short to scroll, but it
// also made the body the focusable ancestor of every word: a click on a pane's text
// focused the body, and Chrome starts Space, PageDown and the arrows from the focused
// element before the node last pressed, so they scrolled the root, which a held
// workspace keeps still, and never the pane under the click. So the body borrows the stop
// for the focus that moves the starting point to the top, and gives it back on the blur.
export function releaseFocus() {
  focusDestination(document.body, "move");
  document.body.blur();
}

// Letting go of what the user is on, the current scope's Escape, is a landing that
// also closes what was shown beside that location: the thread card beside the target they held.
// Other landings reach the page without letting go of anything — `g p`, a surface
// closing — so the release is its own act rather than something read off focus leaving.
let released = () => {};
export function declareRelease(release               ) {
  released = release;
}
// Once: what the release ends may have let go already, as the thread card does when it
// closes with the focus inside it, and a second let-go would land the user again.
let letGoes = 0;
export function release() {
  const before = letGoes;
  released();
  if (letGoes === before) letGo();
}
// A landing on the page is the user going on to it, a `move`. It leaves them at nothing,
// beside what they let go of rather than anywhere else, and each reader `onLetGo` names
// hears that node once the landing is done (records/current-target.js, `walkOrigin`). A closer
// whose layer stands for a place on the page, as a thread card stands for its target,
// names that place as `from`, since the node focused in the layer is beside nothing.
const letGoReaders                                  = new Set();
export const onLetGo = (read                            ) => {
  letGoReaders.add(read);
  return () => letGoReaders.delete(read);
};
export function letGo(from                 = focused(readAtom)) {
  letGoes++;
  landAtReading(from);
  if (from && from !== document.body) for (const read of letGoReaders) read(from);
}

// A landing names no current location, but it does name where the user reads: the block
// Tab now starts from, or the body where none took focus. Readers of where the user reads,
// rather than where they stand, hear it (readings/reading-regions.js, `actedAt`).
const landingReaders                                = new Set();
export const onLanding = (read                          ) => {
  landingReaders.add(read);
  return () => landingReaders.delete(read);
};
// The landing alone: the user at nothing, with Tab starting from the block read on
// screen beside `from`, as a move, so no hold takes the node they left for a place a
// change dropped them from. A return to a working place lands so where it puts focus
// nowhere (records/history.js, `returnPlace`).
export function landAtReading(from                 = null) {
  const held = focused(readAtom)                      ;
  const block = readingBlock(from);
  // Focus `block` so Tab starts there, then blur it; readers hear that the user is at
  // nothing, as a move. They hear neither half: let through, the passing arrival
  // reaches every reader of where the user is, and the walk cursor
  // (records/current-target.js) takes it for an arrival at a target and drops a parked
  // walk, so the next `t` starts over. No platform call sets where Tab starts without a
  // focus: a selection collapsed into the block moves it in Firefox alone, and drops
  // the user's selection there.
  let landedAt                 = null;
  try {
    withoutFocusEvents(() => {
      const landed = block?.isConnected ? focusDestination(block, "move") : null;
      if (landed) {
        nativeFocusTarget(landed).blur();
        landedAt = block ;
      } else {
        releaseFocus();
        landedAt = document.body;
      }
      // A page an open modal holds inert takes no focus, so the landing above moved
      // nothing.
      held?.blur();
    });
  } finally {
    // A landing that throws still moves the readings to where it left the user, as a
    // close that throws does (`closeLayer`), and tells the landing's readers only where
    // it landed.
    publishReadingLanding(landingReaders, landedAt);
  }
}

// Handing the user back when a layer closes with them inside it. The closer names where,
// most particular first — the control whose press opened the layer, the proxy the layer's
// subject has on the page, the door a folded toolbar shows in a control's place — and the
// user lands on the first that takes focus. The page's body is nowhere: an opener read
// while nothing held focus names no place to return to.
//
// A destination still in the document may not take focus yet: reconciliation can
// replace a control in the same task, and the paint the close asked for may still hold
// it hidden. So where none lands but one is still there, the list is read once more on
// the next frame. A destination then gone or hidden is gone for good — the layer it
// was in closed while this one was up — and the user lands where `letGo` puts them,
// which is also where a closer that names nothing sends them. Focus placed anywhere in
// that frame keeps its place: a user who moved on, or a caller that landed them itself,
// said the newer word. That is the placement count every hold reads, so a move between
// two nodes of one shadow tree counts as well.
export function handBack(...destinations                                         ) {
  const places = destinations.flatMap((place) =>
    place && focusElement(place) !== document.body ? [place] : [],
  );
  // A reader of a landing that moved the user elsewhere said a newer word, and no
  // later destination lands over it.
  const landed = () => {
    const at = getPlacements();
    return places.some((place) => {
      if (getPlacements() !== at) return true;
      return (
        placeable(focusElement(place)) && Boolean(focusDestination(place, "return"))
      );
    });
  };
  if (landed()) return;
  if (!places.some((place) => focusElement(place).isConnected)) {
    letGo();
    return;
  }
  // The close has already hidden its focused control. Give the next key the page
  // while a connected return target has one frame to become focusable again.
  const yielded = !drawn(deepFocus());
  if (yielded) releaseFocus();
  const began = getPlacements();
  const pendingInput = inputCount();
  nextRender(() => {
    if (
      inputCount() !== pendingInput ||
      getPlacements() !== began ||
      (yielded && deepFocus() !== document.body) ||
      landed()
    )
      return;
    letGo();
  });
}
