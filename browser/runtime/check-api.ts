/* Core observations and native-browser arrangements share the running kernel.
   This diagnostic entry is separate from package authoring. Pure rules are tested
   at their source owner in Node; optional physical geometry lives in the overlay's
   check-api.js so core checks never load that renderer. */
export { startNearWork } from "./readings/presentation.js";
export { declarationFor, declaredElements, registry } from "./state/registry.js";
export { setButtonAttributes } from "./shared/controls.js";
export { readWidgetOutput } from "./state/widget-output.js";
export { validationWidgetStates } from "./validation.js";
export {
  drawsAbsentParts,
  visualPartProblems,
  visualParts,
} from "./state/visual-parts.js";
// The one-shot reader a probe hands a public reader that takes `get` (`/runtime/leaf.js`).
export { readAtom, until } from "./base/state-atom.js";
export { recorderAtom } from "./host/recorder.js";
export {
  readApplication,
  watchSemantic,
  applicationPresented,
  readApplicationPresentation,
  whenApplicationPresented,
  whenApplicationRegionsPresented,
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
  visualAt,
  drawnItems,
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
  landingClearance,
  landingInsets,
  seenRect,
  growthAfterIsSeen,
  stuckBox,
  stackLevel,
  shownParts,
  markedParts,
} from "./dom/geometry.js";
export { isAuthoredNode, inChrome, LEAF_DRAWN, uiInside } from "./base/ui-marks.js";
export { anchoringIsReady } from "./readings/anchor-resolution.js";
export { proseRect, windowHoldsCard } from "./readings/content-layout.js";
export { contributionEntries, registerContribution } from "./features/contributions.js";
export { NOTICE_MS } from "./transport/notifications.js";
import { Notifications, type NotificationsService } from "./transport/notifications.js";
import { Errors, type ErrorsService } from "./transport/errors.js";
import {
  InteractionLog,
  type InteractionLogService,
} from "./transport/interaction-log.js";
import { StateFeed } from "./host/state-feed.js";
import type { DiagnosticServices } from "./document-root.js";
import {
  captureDocumentBoundary,
  documentCapability,
} from "./base/document-context.js";

const service = <I extends DiagnosticServices, S>(tag: Context.Key<I, S>): S =>
  Context.get(documentCapability("diagnostics"), tag);

export const notice = (...args: Parameters<NotificationsService["notice"]>) =>
  service(Notifications).notice(...args);
export const raiseError = (...args: Parameters<ErrorsService["raiseError"]>) =>
  service(Errors).raiseError(...args);
export const passErrors = (...args: Parameters<ErrorsService["passErrors"]>) =>
  service(Errors).passErrors(...args);
export const recordInteraction = (
  ...args: Parameters<InteractionLogService["record"]>
) => service(InteractionLog).record(...args);
export const onClockTick = (listener: () => void) =>
  service(StateFeed).onClockTick(listener);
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
export { carriersOf, scrollersOf } from "./readings/scroll-containers.js";
export { readingLine } from "./readings/user-place.js";
export {
  layoutBox,
  pageDocument,
  inPage,
  pageText,
  findQuote,
  segmentsIn,
  spanIn,
  textNodesUnder,
} from "./readings/passages.js";
export { pageMatches } from "./readings/passage-search.js";
export { shallowSigs } from "./records/projection/presentation.js";
export { keyReading } from "./dom/keyboard/shown-keys.js";
// A key binding as the keys Leaf shows spell it on this platform.
export { spell } from "./dom/keyboard/bindings.js";
// The commands filed under a scope's name, wherever the user is.
export { scopesNamed } from "./dom/keyboard/key-scopes.js";
// A press of the command at an address, as a finger asks for it from the page's controls.
export { askKey } from "./dom/keyboard/key-scopes.js";
// What a test gives an element of its own its keys with.
export { KeyScopeRows } from "./dom/keyboard/key-scopes.js";
export { mountRoot } from "./readings/effect-root.js";
export { draftHasContent, draftsWaiting, loadDraft } from "./records/drafts.js";
// A comment's draft as the comment box keeps it, which a test writes as a visit left it.
export { commentDraft, saveDraft } from "./records/drafts.js";
export { captureDraftEditing } from "./records/draft-editors.js";
export { focused, onLocationChange, ShownFocus } from "./dom/focus.js";
export { holdFocus } from "./dom/focus-holds.js";
export { releaseFocus } from "./dom/focus-layers.js";
export { closeNativeLayer, returnFocus } from "./readings/focus-return.js";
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
export { observeQueuedWork } from "./shared/queued-work.js";
export { carriedBy, clippingAxes } from "./shared/rect.js";
export { exceptionText } from "./shared/exception.js";
export { failureBox } from "./shared/failure.js";
export { motionEasing } from "./shared/motion-timing.js";
export { overflowStyle, userScrollport } from "./shared/scroll-range.js";
export { DRAWING } from "./shared/shown-box.js";
export { LAYOUT } from "./shared/widget-events.js";
export {
  builtIn,
  closedOver,
  closestAcross,
  closings,
  composedParentNode,
  drawnElements,
  holdingElement,
  innermostAt,
  isElement,
  isHTML,
  isSVG,
  isText,
  openRoot,
  renderedParent,
  renderedUnder,
  skipped,
  treesUnder,
} from "./shared/shadow-tree.js";
export { shadowHost } from "./shared/shadow-host.js";
export { threadCounts } from "./shared/thread-readings.js";
export { RUNTIME_PAINT_ATTRIBUTE } from "./base/page-paint.js";
export { shownScheme } from "./base/color-scheme.js";
export { pageScroller } from "./dom/scrolling.js";
export {
  readingBlock,
  sectionsInView,
  capturePlace,
  placeNode,
  restorePlace,
} from "./readings/reading-place.js";
export const replaceEntry = (url?: string | URL | null | undefined, state?: unknown) =>
  service(History).replaceEntry(url, state);
// The events the runtime says that the suite listens for: a command's run ending, the
// page's interface standing, and, as a type only, since its owner loads the text field, a
// field's own edit.
export { COMMAND_INVOKED } from "./dom/keyboard/key-scopes.js";
export { PAGE_INTERFACE } from "./readings/presentation.js";
export type { BEFORE_EDIT } from "./annotations/composing/text-field.js";
// What a copy control says once a copy settles.
export { COPIED, COPY_FAILED } from "./transport/copy-control.js";
// The ledger of the tab's trips the root carries (`data-lf-traffic`).
export type { TrafficLedger } from "./transport/traffic.js";
// The highlight names the comment marks and syntax coloring paint in.
export {
  MARK as COMMENT_MARK,
  PENDING as PENDING_MARK,
} from "./annotations/comment-marks.js";
export { SYNTAX_HIGHLIGHT_PREFIX } from "./shared/syntax-tokens.js";
// Where the page serves a file of its `/media/` directory, as the published site's
// verifier asks of a release (dev/in_page/website.ts).
export { scopedMediaUrl } from "./records/media.js";
// A revision's reload, and the return to a history entry under way, which the suite
// starts and reads beside a navigation. A reading before the document's root opens,
// as a probe of a reload's new document can make while its widgets load, finds none.
export const pendingRestoration = () =>
  captureDocumentBoundary(document) && service(History).pendingRestoration();
// What the tab keeps of a page as it leaves: its entry's checkpoint and its saved view.
export type { EntryRecord } from "./records/history.js";
export type { CapturedView } from "./records/history.js";
export { heldQuestion, placeOf } from "./records/current-target.js";
export { walkOrigin } from "./records/walks.js";
export { walkPosition, widgetPlace } from "./records/walk-position.js";
// Where placement puts a thread: the part of the page over an element, and the open
// conversations about a place.
export { conversationsAbout, partOver } from "./records/thread/placement.js";
// Every anchor placed again as the page stands, as a draw that can move one asks.
export const placeAgain = () => service(AnchorPlacement).placeAgain();
export { nativeLayers, showNativeLayer } from "./dom/layer-stack.js";
export { elementFrame } from "./dom/element-frame.js";
export { elementBorderFrame, innerBox, scrollAxes } from "./dom/element-axes.js";
export { fitsWhole, alreadyShown, scrollMargin } from "./readings/landing-scroll.js";
export { scrolling, setScroll, watchScrollEnds } from "./dom/arrivals.js";
export {
  chromeSheet,
  chromeSharedClasses,
  marksSheet,
  annotationSheet,
} from "./base/stylesheets.js";
export { chromeRest, PAGE_SCOPE, tabValue } from "./state/storage.js";
// The user's preferences a test arranges as the user would have, and the registry
// that sets them.
export { documentRuntime } from "./base/effect-runtime.js";
export { invalidate } from "./base/state-atom.js";
// Moves as the margin has laid out its rows.
export { marginLaidOut } from "./readings/target-paint-geometry.js";
export {
  frameVisibility,
  onFrameVisibility,
  readSampleVisibility,
} from "./base/frame-visibility.js";
export { releaseReachStop } from "./dom/focus-targets.js";
export { reveal } from "./dom/widget-elements.js";
export { dragHeld } from "./dom/press.js";
export { replyIsEditing } from "./records/thread/replies.js";
export { THREAD, SAY_BOX } from "./records/thread/selectors.js";
export { registerSampleCommand } from "./host/sample-child.js";
// What a live sample's private port carries each way.
export type { ChildMessage, ParentMessage } from "./base/sample-protocol.js";
export { replayWidgets } from "./host/widget-host.js";
export { bringBackSurfaceOf } from "./readings/off-flow.js";
export { DIRECT_PRESSES, TEXT_BOX, WORKS } from "./dom/control-selectors.js";
export {
  readingIsContinuous,
  readingReturn,
  completeReadingReturn,
  watchReadingContinuity,
} from "./base/reading-continuity.js";

export { servedElements } from "./features/version.js";
export const showLatest = () => service(Versions).showLatest();

export { holdsRange, pageRange } from "./dom/native-selection.js";
// The mounted application's diagnostic operations: render probes and in-page helpers
// call these bound operations instead of looking up services generically.
export { leafServicesLayer } from "./host/leaf-services.js";
export { PAGE_OUTPUT_SCOPE } from "./state/page-source.js";
export { heldThreadsAtom } from "./records/thread/primary-reader.js";
export const threadActions = () => service(ThreadActions);
export const navigateToDatum = (
  ...args: Parameters<Context.Service.Shape<typeof PageNavigation>["navigateToDatum"]>
) => service(PageNavigation).navigateToDatum(...args);
export const serverClient = () => service(ServerClient);
export const leafServicesContext = () => documentCapability("diagnostics");
import { readAtom, type AtomRead } from "./base/state-atom.js";
import { Context } from "/vendor/effect.js";
import { History } from "./records/history.js";
import { AnchorPlacement } from "./records/thread/anchor-placement.js";
import { Versions } from "./features/version.js";
import { ThreadActions } from "./records/thread/actions.js";
import { CommandDispatch, PageNavigation } from "./records/app-services.js";
import { ServerClient } from "./transport/server-client.js";
import type { WidgetCommand } from "./records/pending/dispatch.js";
import { widgetDescriptorFor } from "./records/widget-descriptors.js";
import { applicationState } from "./state/semantic-state.js";
import type { WidgetReading } from "./state/widget-reading.js";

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
  const delivery = service(CommandDispatch).dispatchWidget(descriptor, command);
  return delivery ? { reading: readWidget(owner), delivery } : null;
};
