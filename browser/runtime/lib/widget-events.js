/* Compiled from widget-events.ts by build/typescript.mjs; edit that file. */ /* The events with which a widget tells its host what Leaf needs to hear, by name.

   Leaf reads each event from outside. The user's hold on
   something in an element is `lf-hold` (`HOLD`). A failure is an `error` event
   (failure.js), and drawing an element that draws itself has still under way a
   `pending-task` event (pending-task.js). A
   rearrangement inside an unchanged box is `lf-layout` (`LAYOUT`), which the readers that
   measure what a widget holds hear. Words for a listener are `lf-announce` on the window,
   which Leaf says in the page's live region (transport/notifications.js). Where a step of a walk of the widget's own landed is `lf-walk` (`WALK`),
   which a Leaf page's panel says (records/walk-position.js). Words telling the user that
   something they did has not taken are `lf-error` on the window, which a Leaf page keeps
   in its Errors list (transport/errors.js). */

// A hold the user has on something in an element, as through a drag, a keyboard grab or
// a scrub: a bubbling, composed event the element dispatches as the hold starts, whose
// `complete` property is a promise it settles as the hold ends. While it stands a Leaf
// page applies no revision and takes nothing back (dom/widget-elements.js, `dragHeld`), so
// nothing replaces the nodes under the user's hand.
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
// listen for it instead of watching every DOM mutation. A thread pass, which asks a
// widget that seats threads for its outlets again, follows the event and no resize
// (annotations/anchor-controls.js), so such a widget says it after any change in the data it shows.
export const LAYOUT = "lf-layout";
/** Say `el`'s layout changed, as Leaf says for an element it drives. */
export const layoutChanged = (el         ) =>
  void el.dispatchEvent(new CustomEvent(LAYOUT, { bubbles: true, composed: true }));

// Words a listener should hear now, such as where a step put the reader: a widget
// dispatches an `lf-announce` CustomEvent on the window carrying them as its `detail`.
// Leaf says them in the page's live region.
export const ANNOUNCE = "lf-announce";
// Where a step of a widget's own walk landed, as a diff's step to its next hunk: a
// bubbling, composed CustomEvent the widget dispatches on the stop the step landed on,
// whose `detail` is the place, `{noun, position, total, list}`. Leaf's panel says it
// for the step's moment where the list runs out of view (records/walk-position.js). The same
// event with no `detail`, on the same stop, says the user has left the stop without
// stepping, as a chart's pointer takes its reader to another point, and Leaf's panel
// stops saying the place.
export const WALK = "lf-walk";
