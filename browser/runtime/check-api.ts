/* Core observations and native-browser arrangements share the running kernel.
   This diagnostic entry is separate from package authoring. Pure rules are tested
   at their source owner in Node; optional physical geometry lives in the overlay's
   check-api.js so core checks never load that renderer. */
export { startNearWork } from "./readings/presentation.js";
export { declarationFor, registry, upgrades } from "./state/registry.js";
export { observePublishedOutputs } from "./state/widget-output.js";
export { readPageSource } from "./state/page-source.js";
export { isPagePaint } from "./readings/declared-marks.js";
export { opensElsewhere } from "./base/links.js";
export { validationWidgetStates } from "./validation.js";
export { drawsAbsentParts, visualPartProblems } from "./state/visual-parts.js";
// The one-shot reader a probe hands a public reader that takes `get` (widget-api.js).
export { readAtom } from "./base/state-atom.js";
export {
  readApplication,
  watchSemantic,
  applicationPresented,
  readApplicationPresentation,
  presentDocument,
  whenApplicationPresented,
  whenApplicationRegionsPresented,
  whenDocumentPresented,
} from "./state/semantic-state.js";
export {
  USER_VIEW_RESTORE_CASES,
  THREADS_IN_PANEL_KEY,
} from "./state/restore-state.js";
export { restoreThreadsInPanel } from "./records/thread/threads-in-panel.js";
export {
  ADDRESSABLE,
  anchorForRange,
  resolveAnchor,
  aimTargets,
  aimTargetAt,
  captured,
  visualParts,
} from "./readings/anchor-resolution.js";
export {
  shownBand,
  shownBox,
  shownRect,
  visibleBand,
  landingBand,
  userScrollport,
  seenRect,
  growthAfterIsSeen,
  stuckBox,
  stackLevel,
  shownParts,
  markedParts,
} from "./dom/geometry.js";
export { authorWrote, inChrome, uiInside } from "./base/ui-marks.js";
export { anchoringIsReady } from "./readings/anchor-resolution.js";
export { windowHoldsCard } from "./readings/content-layout.js";
export { CONTRIBUTION_ENTRY_SCHEMA } from "./base/contribution-model.js";
// The margin's own registration, which a widget reaches through `Contribute`
// (effect-widget.js) and the suite calls directly, with every option it takes.
export { registerContribution } from "./features/contributions.js";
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
  userReadingRegion,
  readingRegionFor,
  effectiveScroller,
  readingRegion,
  unconcealedReadingRegions,
  regionScrollBehavior,
  preserveReadingRegions,
  watchReadingRegionTransitions,
} from "./readings/reading-regions.js";
export { carriersOf, scrollersOf } from "./readings/scroll-containers.js";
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
} from "./readings/passages.js";
export { shallowSigs } from "./records/projection/presentation.js";
export {
  commandDeclarationsWithin,
  paintKeys,
  setContributedCommands,
} from "./dom/keyboard/scopes.js";
export {
  commandRoutes,
  allBindings,
  commandEntries,
  commandPresentations,
  live,
} from "./dom/keyboard/bindings.js";
export {
  availableCommandRoutes,
  stack,
  executeCommand,
} from "./dom/keyboard/dispatch.js";
export { draftHasContent, draftsWaiting, loadDraft } from "./records/drafts.js";
export { captureDraftEditing } from "./records/draft-editors.js";
export { focused, onCurrentLocation } from "./dom/focus.js";
export { holdFocus } from "./dom/focus-holds.js";
export { handBack, releaseFocus } from "./dom/focus-layers.js";
export { ringBox } from "./dom/focus-paint.js";
export {
  fieldCaret,
  fieldMoved,
  takesLetters,
  tabStops,
  typesText,
} from "./dom/focus-targets.js";
export { setChildren } from "./dom/dom-children.js";
export { move } from "./dom/dom-move.js";
export { selectionAnchor } from "./annotations/composing/capture.js";
// A range's owner's word of where the pointer rests, as a passage mark's is.
export { PREVIEW_TIMERS, pointRange } from "./annotations/preview.js";
export { TEXT_BLOCK } from "./state/kernel-facts.js";
export { afterScript, renderingState } from "./base/rendering.js";
export { pageScroller } from "./dom/scrolling.js";
export {
  readingBlock,
  blocksOnScreen,
  capturePlace,
  placeNode,
  restorePlace,
} from "./readings/reading-place.js";
export { replaceEntry } from "./records/history.js";
export { walkOrigin, heldObligation, placeOf } from "./records/current-target.js";
export { beginWalk, walkPosition } from "./records/walk-position.js";
export { threadCounts } from "./state/thread/model.js";
export { closeNativeLayer, nativeLayers, showNativeLayer } from "./dom/layer-stack.js";
export { elementFrame } from "./dom/element-frame.js";
export {
  carriedBox,
  elementBorderFrame,
  innerBox,
  scrollAxes,
} from "./dom/element-axes.js";
export { fitsWhole, alreadyShown } from "./readings/landing-scroll.js";
export {
  browserScrolls,
  holdScroll,
  scrolling,
  setScroll,
  watchScrollEnds,
} from "./dom/arrivals.js";
export { pageScopes } from "./dom/keyboard/register.js";
export {
  chromeSheet,
  chromeSharedClasses,
  marksSheet,
  annotationSheets,
} from "./base/stylesheets.js";
export { writingStore, userStore, PAGE_SCOPE } from "./state/storage.js";
export { tabStore } from "./state/tab-store.js";
export {
  frameVisibility,
  onFrameVisibility,
  readSampleVisibility,
} from "./base/frame-visibility.js";
export { createDocumentPass } from "./base/presentation.js";
export { reachScrollers } from "./dom/reach.js";
export { releaseReachStop } from "./dom/focus.js";
export { reveal, dragHeld } from "./dom/widget-elements.js";
export { replyIsEditing } from "./records/thread/replies.js";
export { THREAD, SAY_BOX } from "./records/thread/selectors.js";
export { registerSampleCommand } from "./host/sample-child.js";
export { replaySeat } from "./host/widget-seat.js";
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
export { colourableAs, colouredAs } from "./readings/syntax.js";

export { pageRange } from "./dom/native-selection.js";
export { leavesOffered } from "./host/live-leaves.js";
// The mounted application's Effect services, with every option they take: the render
// gate opens each thread that holds markup without moving focus or the page.
export { leafServices } from "./host/leaf-services.js";
export {
  CommandDispatch,
  PageNavigation,
  ThreadActions,
  WidgetProjection,
} from "./host/app-services.js";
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
