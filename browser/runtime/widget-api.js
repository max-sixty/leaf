/* Compiled from widget-api.ts by build/typescript.mjs; edit that file. */ /* The functions page scripts and widgets import from Leaf. Capabilities come from their
   domain owners; optional hosts load when requested. Owners import one another,
   and leaf.js only boots.

   The runtime tree is not the set of importers: package widget modules reach this file
   over HTTP from the served page, as `/runtime/widget-api.js`. What only the render
   gate's probes read belongs in check-api.js instead.

   Every export is supported for independent and bundled packages alike; the
   references/extending-leaf.md files document each one. Kernel widgets import private
   capabilities from their owners rather than lending them through this surface.

   Besides calling these, a widget gets Leaf's features through what Leaf reads from
   outside it: the events it dispatches (lib/widget-events.js), the keys it declares as
   `lfCommands`, what pointing at an element reads (`lfPreview`, annotations/preview.js,
   `lf-preview` as that changes, and `lf-preview-ended` as the preview goes), the words it
   asks a listener to hear (`lf-announce`), where a step of its own walk landed
   (`lf-walk`, records/walk-position.js), the inventory of Comment targets it states
   (`data-lf-part` marks or `lfParts`, state/visual-parts.js), and the parts it marks for
   Leaf to dress, a block's Copy control (`data-lf-copy`, records/code-copy.js) and a
   quiet word (`data-lf-quiet`, records/native-content.js).

   Shared web code that reaches none of Leaf's is no part of this surface: it is the
   library's (lib/; browser/runtime/AGENTS.md, "The library of shared web code").

   Each export is a name every package author learns, so one joins this file only
   after the questions in packages/AGENTS.md, "A widget's need of Leaf".

   A reader of what Leaf knows takes `get` first (inside a `Component` query or atom
   reader) and reads through it what it reads of Leaf's state and `Source`, so the widget
   follows only what the reading read. Code that reads once, outside a reactive query (as
   a `Command`, `Mount`, or preview does), passes `readAtom` in `get`'s place. Its owner's
   form without `get` is the runtime's own. */
import { deferredArrival } from "./readings/presentation.js";
import { growthIsSeen } from "./dom/geometry.js";
import { mounted, requireMounted,                         } from "./host/mounted.js";
import { holdPlace as holdReadingPlace } from "./readings/user-place.js";
import { PendingTaskEvent } from "./lib/pending-task.js";
import { PresentCopy as presentCopy } from "./transport/copy-control.js";
export { whileConnected, frameFor } from "./dom/arrivals.js";
// What code outside a widget's `inputs` passes in `get`'s place: it reads once and follows
// nothing (the header).
export { readAtom } from "./base/state-atom.js";
export { shadowStage } from "./dom/shadow-stage.js";
export { asSearchField } from "./dom/control-labels.js";
export { focusDestination } from "./dom/focus.js";
export { onUserInput } from "./dom/focus-targets.js";
export { retainUserIntent } from "./dom/user-intent.js";
export { scrollIntoView } from "./readings/landing-scroll.js";
export { scrollersOf } from "./readings/scroll-containers.js";
export { move } from "./dom/dom-move.js";
export { setChildLists, setRenderedChildren } from "./dom/dom-children.js";
export { langForPath } from "./base/language-paths.js";

// `elementById(get, address, from)`: legacy element lookup; new single-tree widgets use
// `sourceById(get, id, scope)` and `readPageSource(get)` instead.
export { elementNamed as elementById } from "./readings/anchor-resolution.js";
export { sourceNodeById as sourceById } from "./state/widget-output.js";
export { readPageSource } from "./records/leaf-root.js";
// `nameOf(get, thing)`: the name Leaf gives an element, the page, a thread or an
// obligation, in words.
export { nameOf } from "./panel/names.js";
// `titledElement(get, heading)`: the element a heading titles, its hgroup and the
// section or article that opens with it, which a count per heading counts under that
// heading.
export { titledElementWith as titledElement } from "./readings/addressable-names.js";
// What a place on the page previews: its name, first parts, state and conversations.
export { placePreview } from "./annotations/place-preview.js";
// `anchorLabel(get, anchor, about)`: the name Threads, the margin, and reactions give a
// comment's anchor.
export { anchorLabelWith as anchorLabel } from "./records/thread/messages.js";
// `growthIsSeen(element)`: whether the element changing size now would move what the
// user sees, as scroll anchoring and the chrome leave it.
export { growthIsSeen, landingInsets, shownWindow } from "./dom/geometry.js";
export { alreadyShown } from "./readings/landing-scroll.js";
// Holding what the reader reads across one change the browser's scroll anchoring
// can't keep still, such as one hiding what it anchors.
export function holdPlace(
  column         ,
  standIn                                                ,
) {
  return holdReadingPlace(column, standIn, mounted()?.flushMarginLayout);
}
// Hearing each move of the user's current location with its cause
// (`onCurrentLocation`), following the primary pointer's press (`onPress`), and hearing
// a press that lands away from a surface (`onPressAway`).
export { onCurrentLocation } from "./dom/focus.js";
export { onPress, onPressAway } from "./dom/press.js";
// `readObligations(get, region?)`: the page's obligations, or those a region of it
// holds by the rule every count and walk of them reads, with whether the region's
// markup asks the user something.
export { readObligations } from "./records/obligations/place.js";
export { comparisonChanges } from "./features/version.js";
export { answerWordsWith as answerWords } from "./records/obligations/answer.js";
export const wireInput                                  = (...args) =>
  requireMounted().wireInput(...args);
export { rowWalk } from "./records/walk-position.js";
export { presentContributionEntry } from "./features/contribution-controls.js";
export { pageLinks } from "./records/page-markdown.js";
export { scopedMediaUrl } from "./records/media.js";
export { scrollerFor, showReadingSubject } from "./readings/reading-regions.js";
// `phrasing` reads only an element's tag and the layer's registry, so it takes no `get`.
export { named, phrasing, saysWith as says } from "./readings/passages.js";
export { boundFile } from "./host/file-api.js";
export { draft } from "./records/draft-delivery.js";
export { backgroundFlash, motion } from "./dom/motion.js";
// A package's routes past presentation all declare the arrival, so a widget cannot
// defer without the page knowing: `afterPresentation` waits for presentation and
// `whenNear` for the reader to near a node, then each runs its callback (and Effect UI
// components can hold arrival declaratively via `HoldPresentation(key, { until: "arrived" })`
// in `effect-widget.js`). `afterPresentation`'s callback may return work the widget has
// already started, which it counts from its call.
export { afterPresentation, whenNear } from "./readings/presentation.js";
// Attach clipboard feedback to the button a widget drew for its current value.
export function PresentCopy({
  value,
  success,
  error,
}



 ) {
  return presentCopy({ value, success, error });
}
export { dressCode } from "./readings/code-dressing.js";
export { readHistory } from "./state/semantic-state.js";
export { aimedAt } from "./dom/widget-elements.js";

// The CodeMirror view class Leaf's own editors use, built over the CodeMirror module
// the caller imported, so CodeMirror stays off a page's opening; the runtime loads it once
// the page has presented.
export { leafEditorView } from "./annotations/editor-view.js";

// Render a declared template or a generated document as an isolated live Leaf page.
// The returned host owns readiness, the frame's height, Reset and disposal
// (live-samples.md). A block's frame the reader sees as it mounts is drawing under way
// (lib/pending-task.js), read here in the caller's stack: the page's presentation
// waits for it, or the gesture whose rendering showed the frame owns its fit. The host
// says when that drawing is in (host/sample.js, `landed`).
export async function mountSample(
  frame                                                              ,
  options                                                              ,
)                                                                     {
  options.signal?.throwIfAborted();
  const landing                                    =
    !options.window && growthIsSeen(frame) ? Promise.withResolvers() : null;
  if (landing) frame.dispatchEvent(new PendingTaskEvent(landing.promise));
  try {
    // The page counts the sample's arrival from here; the host counts it once it starts.
    const owner = await deferredArrival(import("./host/sample.js"));
    options.signal?.throwIfAborted();
    return owner.mountSample(frame, options, landing && landing.resolve);
  } catch (error) {
    landing?.resolve();
    throw error;
  }
}
export { wear } from "./dom/dress.js";
// What the page calls its agent, as On <agent> names it, for `lf-tally`'s words.
export { agentName } from "./state/semantic-state.js";
// The page node the user's current location stands for, through a margin entry or a
// thread card, as `lf-deck` asks whether the user is on its open card.
export { placeOf } from "./records/current-target.js";
