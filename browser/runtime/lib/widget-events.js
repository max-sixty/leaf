/* Compiled from widget-events.ts by build/typescript.mjs; edit that file. */ /* The events with which a widget tells its host what Leaf needs to hear, by name.

   Leaf reads each event from outside. The user's hold on
   something in an element is `lf-hold` (`HOLD`). A failure is an `error` event
   (failure.js), and drawing an element that draws itself has still under way a
   `pending-task` event (pending-task.js). A
   rearrangement inside an unchanged box is `lf-layout` (`LAYOUT`), which the readers that
   measure what a widget holds hear. A page script's words for a listener are
   `lf-announce` on the window, which Leaf says in the page's live region
   (transport/notifications.js). Words telling the user that
   something they did has not taken are `lf-error` on the window, which a Leaf page keeps
   in its Errors list (transport/errors.js). */

// A hold the user has on something in an element, as through a drag, a keyboard grab or
// a scrub: a bubbling, composed event the element dispatches as the hold starts, whose
// `complete` property is a promise it settles as the hold ends. While it stands a Leaf
// page applies no revision, doesn't reload for an updated Leaf, and ⌘Z waits
// (dom/press.js, `dragHeld`), so nothing the user can't see coming replaces the nodes
// under their hand. A press that names what it takes back, as a widget's own Undo does
// (`UndoAction`), still acts at once.
export const HOLD = "lf-hold";

// Starts a hold on `host` (`HOLD`) and returns what ends it.
export function hold(host             )             {
  const { promise, resolve } = Promise.withResolvers      ();
  host.dispatchEvent(
    Object.assign(new Event(HOLD, { bubbles: true, composed: true }), {
      complete: promise,
    }),
  );
  return () => resolve();
}

// ResizeObserver covers size changes. A view swap can instead keep its outer box while
// rearranging descendants, so the widget states that geometry change explicitly, with a
// bubbling, composed event on the element whose parts moved, and geometry readers
// listen for it instead of watching every DOM mutation. Placement places every anchor
// again as the task that says it ends, once for all that say it there, and a package's
// reader finds its outlets again, though neither follows a resize
// (records/thread/anchor-placement.js, `asksToPlaceAgain`), so such a widget says it
// after any change in the data it shows.
export const LAYOUT = "lf-layout";
/** Say `el`'s layout changed, as Leaf says for an element it drives. */
export const layoutChanged = (el         ) =>
  void el.dispatchEvent(new CustomEvent(LAYOUT, { bubbles: true, composed: true }));

// Words a listener should hear now, such as where a step put the reader: a page's own
// script dispatches an `lf-announce` CustomEvent on the window carrying them as its
// `detail`, and Leaf says them in the page's live region. A widget runs `Announce`.
export const ANNOUNCE = "lf-announce";

/** An event telling the page's scripts that Leaf set a control (`tellSet`). */
export class SetByLeaf extends Event {}
// Tell the page's scripts that Leaf set `control` with no act of the user's on it, as
// for an Undo or a setting from another tab, with the `input` and `change` such an act
// sends. Leaf keeps what the user reads in place as the scripts answer
// (readings/user-place.js, `holdSetting`).
export function tellSet(control         ) {
  for (const type of ["input", "change"])
    control.dispatchEvent(new SetByLeaf(type, { bubbles: true }));
}
