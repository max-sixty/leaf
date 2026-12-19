/* Core observations and native-browser arrangements share the running kernel.
   This diagnostic entry is separate from package authoring. Pure rules are tested
   at their source owner in Node; optional physical geometry lives in the overlay's
   check-api.js so core checks never load that renderer. */
export { startNearWork } from "./readings/presentation.js";
export { declarationFor, registry } from "./state/registry.js";
export { observePublishedOutputs, readWidgetOutput } from "./state/widget-output.js";
export { validationWidgetStates } from "./validation.js";
export { drawsAbsentParts, visualPartProblems } from "./state/visual-parts.js";
// The one-shot reader a probe hands a public reader that takes `get` (widget-api.js).
export { readAtom } from "./base/state-atom.js";
export {
  readApplication,
  watchSemantic,
  applicationPresented,
  readApplicationPresentation,
  whenApplicationPresented,
  whenApplicationRegionsPresented,
  watchPresentation,
  widgetRegion,
  attachApplicationPresentation,
} from "./state/semantic-state.js";
export {
  USER_VIEW_RESTORE_CASES,
  THREADS_IN_PANEL_KEY,
  tabEntryAt,
} from "./state/restore-state.js";
export {
  ADDRESSABLE,
  anchorForRange,
  resolveAnchor,
  aimTargets,
  aimTargetAt,
  captured,
  visualParts,
} from "./readings/anchor-resolution.js";
// What a trip to a widget's place comes to, as travel asks it (`revealAddressed`).
export { askWidget } from "./readings/widget-reveals.js";
// What a link's preview names a place.
export { readPlace } from "./annotations/place-preview.js";
export {
  shownBand,
  shownBox,
  shownRect,
  visibleBand,
  landingBand,
  seenRect,
  growthAfterIsSeen,
  stuckBox,
  stackLevel,
  shownParts,
  markedParts,
} from "./dom/geometry.js";
export { authorWrote, inChrome, uiInside } from "./base/ui-marks.js";
export { anchoringIsReady } from "./readings/anchor-resolution.js";
export { proseRect, windowHoldsCard } from "./readings/content-layout.js";
// The margin's own registration, which a widget reaches through `Contribute`
// (effect-widget.js) and the suite calls directly, with every option it takes.
export { contributionEntries, registerContribution } from "./features/contributions.js";
export { NOTICE_MS } from "./transport/notifications.js";
import { Notifications, type NotificationsService } from "./transport/notifications.js";
import { Errors, type ErrorsService } from "./transport/errors.js";
import {
  InteractionLog,
  type InteractionLogService,
} from "./transport/interaction-log.js";
import { StateFeed } from "./host/state-feed.js";

export const notice = (...args: Parameters<NotificationsService["notice"]>) =>
  getService(Notifications).notice(...args);
export const raiseError = (...args: Parameters<ErrorsService["raiseError"]>) =>
  getService(Errors).raiseError(...args);
export const recordInteraction = (
  ...args: Parameters<InteractionLogService["record"]>
) => getService(InteractionLog).record(...args);
export const onClockTick = (listener: () => void) =>
  getService(StateFeed).onClockTick(listener);
export {
  readingRegions,
  shownRegionBounds,
  readingRegionFor,
  effectiveScroller,
  readingRegion,
  unconcealedReadingRegions,
  regionScrollBehavior,
  preserveReadingRegions,
  watchReadingRegionTransitions,
  // The Mount `asReadingRegion` puts on a box, for a box a test draws itself.
  ReadingRegion,
} from "./readings/reading-regions.js";
export {
  carriersOf,
  glideTravel,
  scrollersOf,
  seenLanded,
} from "./readings/scroll-containers.js";
export {
  layoutBox,
  pageDocument,
  inPage,
  pageText,
  findQuote,
  segmentsIn,
  spanIn,
  settledAway,
  textNodesUnder,
  readingParts,
} from "./readings/passages.js";
export { pageMatches } from "./readings/passage-search.js";
export { shallowSigs } from "./records/projection/presentation.js";
// What the page's kept reading says of an element, beside the registry a test adopts
// anew to make the same reading afresh.
export { elementReading } from "./readings/passages.js";
export { addressableLabel } from "./readings/addressable-names.js";
export { adoptRegistry } from "./state/registry.js";
export { keyReading } from "./dom/keyboard/shown-keys.js";
// A key binding as the keys Leaf shows spell it on this platform.
export { spell } from "./dom/keyboard/bindings.js";
// What each drawing of a question offers as its answers.
export { offered } from "./records/questions/offered.js";
// A press of the command at an address, as a finger asks for it from the page's controls,
// and the door an owner outside Effect UI gives its commands through.
export { askKey, declareKeys } from "./dom/keyboard/outside-keys.js";
export { draftHasContent, draftsWaiting, loadDraft } from "./records/drafts.js";
// A comment's draft as the comment box keeps it, which a test writes as a visit left it.
export { commentDraft, saveDraft } from "./records/drafts.js";
export { captureDraftEditing } from "./records/draft-editors.js";
export { focused, onCurrentLocation } from "./dom/focus.js";
export { holdFocus } from "./dom/focus-holds.js";
export { handBack, releaseFocus } from "./dom/focus-layers.js";
export { ringBox } from "./dom/focus-box.js";
export { fieldCaret, takesLetters, tabStops, typesText } from "./dom/focus-targets.js";
export { setChildren } from "./dom/dom-children.js";
// A query under a root and every shadow tree a stage declares beneath it.
export { queryAllUnder } from "./dom/shadow.js";
export { move } from "./dom/dom-move.js";
export { selectionAnchor } from "./annotations/composing/capture.js";
// The target a visual action's proxy stands for, as its view draws it.
export { anchorOf as visualActionAnchor } from "./annotations/visual-actions.js";
export { TEXT_BLOCK } from "./state/kernel-facts.js";
export { afterScript, observePreparations, renderingState } from "./base/rendering.js";
export { RUNTIME_PAINT_ATTRIBUTE } from "./base/page-paint.js";
export { glideTo, pageScroller } from "./dom/scrolling.js";
export { anchorName } from "./dom/css-anchors.js";
export {
  readingBlock,
  blocksOnScreen,
  capturePlace,
  placeNode,
  restorePlace,
} from "./readings/reading-place.js";
export { replaceEntry } from "./records/history.js";
// The events the runtime says that the suite listens for: a command's run ending, the
// page's interface standing, and, as types only, since their owners load the overlay's
// renderer and the text field, the margin's pass and a field's own edit.
export { COMMAND_INVOKED } from "./dom/keyboard/key-scopes.js";
export { PAGE_INTERFACE } from "./readings/presentation.js";
export type { MARGIN_LAYOUT } from "./annotations/annotation-overlay/margin-layout.js";
export type { BEFORE_EDIT } from "./annotations/composing/text-field.js";
// What a copy control says once a copy settles.
export { COPIED, COPY_FAILED } from "./transport/copy-control.js";
// The ledger of the tab's trips the root carries (`data-lf-traffic`).
export type { TrafficLedger } from "./transport/traffic.js";
// The highlight names the comment marks and syntax colouring paint in.
export {
  MARK as COMMENT_MARK,
  PENDING as PENDING_MARK,
} from "./annotations/comment-marks.js";
export { SYNTAX_HIGHLIGHT_PREFIX } from "./readings/syntax.js";
// Where the page serves a file of its `/media/` directory, as the published site's
// verifier asks of a release (dev/leaf_dev/in_page/website.ts).
export { scopedMediaUrl } from "./records/media.js";
// A revision's reload, and the return to a history entry under way, which the suite
// starts and reads beside a navigation.
export { pendingRestoration, reloadAt } from "./records/history.js";
// What the tab keeps of a page as it leaves: its entry's checkpoint and its saved view.
export type { EntryRecord } from "./records/history.js";
export type { CapturedView } from "./features/version-continuity.js";
// The hold of the user's place, over a reading region the suite stands itself.
export { holdUserPlace } from "./readings/user-place.js";
export { registerReadingRegion } from "./readings/reading-regions.js";
export { walkOrigin, heldQuestion, placeOf } from "./records/current-target.js";
export { walkPosition, widgetPlace } from "./records/walk-position.js";
export { threadCounts } from "./state/thread/model.js";
// Where placement puts a thread: the part of the page over an element, and the open
// conversations about a place.
export { conversationsAbout, partOver } from "./records/thread/placement.js";
// Every anchor placed again as the page stands, as a draw that can move one asks.
export { placeAgain } from "./records/thread/anchor-placement.js";
export { closeNativeLayer, nativeLayers, showNativeLayer } from "./dom/layer-stack.js";
export { elementFrame } from "./dom/element-frame.js";
export {
  carriedBox,
  elementBorderFrame,
  innerBox,
  scrollAxes,
} from "./dom/element-axes.js";
export { fitsWhole, alreadyShown } from "./readings/landing-scroll.js";
export { holdScroll, scrolling, setScroll, watchScrollEnds } from "./dom/arrivals.js";
export {
  chromeSheet,
  chromeSharedClasses,
  marksSheet,
  annotationSheets,
} from "./base/stylesheets.js";
export { chromeRest, PAGE_SCOPE, tabValue } from "./state/storage.js";
// The user's preferences a test arranges as the user would have, and the registry
// that sets them.
export { agentLayout } from "./panel/on-list-controller.js";
export { chosenGrouping } from "./panel/on-list-walk.js";
export { documentRuntime } from "./base/effect-runtime.js";
export {
  frameVisibility,
  onFrameVisibility,
  readSampleVisibility,
} from "./base/frame-visibility.js";
export { releaseReachStop } from "./dom/focus.js";
export { reveal, dragHeld } from "./dom/widget-elements.js";
export { replyIsEditing } from "./records/thread/replies.js";
export { THREAD, SAY_BOX } from "./records/thread/selectors.js";
export { registerSampleCommand } from "./host/sample-child.js";
// What a live sample's private port carries each way.
export type { ChildMessage, ParentMessage } from "./base/sample-protocol.js";
export { replayWidgets } from "./host/widget-seat.js";
export { bringBackSurfaceOf } from "./readings/off-flow.js";
export { DIRECT_PRESSES, TEXT_BOX, WORKS } from "./dom/control-selectors.js";
export {
  readingIsContinuous,
  readingReturn,
  completeReadingReturn,
  watchReadingContinuity,
} from "./base/reading-continuity.js";

export { servedElements } from "./features/version.js";
export { versionPicker } from "./features/version-picker.js";

export { pageRange } from "./dom/native-selection.js";
// The mounted application's Effect services, with every option they take: the render
// check opens each thread that holds markup without moving focus or the page.
export { leafServices } from "./host/leaf-services.js";
export { CommandDispatch, PageNavigation } from "./host/app-services.js";
export { ThreadActions } from "./records/thread/actions.js";
// The errors service whole, for an error a tool raises and then passes (`passErrors`).
export { Errors } from "./transport/errors.js";
export { getService, provideDocumentLayer } from "./base/document-context.js";
import { readAtom, type AtomRead } from "./base/state-atom.js";
import { CommandDispatch } from "./host/app-services.js";
import { getService } from "./base/document-context.js";
import type { WidgetCommand } from "./records/pending/dispatch.js";
import { widgetDescriptorFor } from "./records/widget-descriptors.js";
import { applicationState } from "./state/semantic-state.js";
import { immutable, type WidgetReading } from "./state/widget-reading.js";

/** Read a widget owner's current semantic reading by its authored `{ id, tag }`. */
export function readWidget(owner: Element, get: AtomRead = readAtom): WidgetReading {
  const descriptor = widgetDescriptorFor({ id: owner.id, tag: owner.localName });
  if (!descriptor)
    throw new Error(
      `leaf: <${owner.localName}>#${owner.id || "(missing id)"} has no captured widget descriptor`,
    );
  return get(applicationState.selectWidget(descriptor).atom);
}

export const dispatchWidget = (owner: Element, command: WidgetCommand) => {
  const descriptor = widgetDescriptorFor({ id: owner.id, tag: owner.localName });
  if (!descriptor)
    throw new Error(
      `leaf: <${owner.localName}>#${owner.id || "(missing id)"} has no captured widget descriptor`,
    );
  const delivery = getService(CommandDispatch).dispatchWidget(descriptor, command);
  return delivery ? immutable({ reading: readWidget(owner), delivery }) : null;
};
