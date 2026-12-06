/* Private top-layer composition root for browser state, optimistic work, presentation,
   and collaborating runtime owners.

   Importing this module is inert. leaf.js supplies the initial document snapshot and
   optional dynamically imported annotation overlay once, mounts the application before
   widget upgrade, and runs DOM attachment, owner mounts, and startup. Runtime owners
   and the public widget facade reach the mounted application through host/mounted.js.

   TODO(2026-12-06): Consolidate `mountChrome` roots and chrome custom elements
   (`LeafText`, `MarginClusterView`, `FloatingPanel`) into one chrome root, and retire
   `AtomRead`, `state/kept.ts`, `regionPresenter`, `dom/focus.ts`, `dom/keyboard/`,
   and `records/thread/anchor-placement.ts`'s settle-on-read. */
import { documentRuntime } from "./base/effect-runtime.js";
import { createStateAtom, readAtom, type AtomRead } from "./base/state-atom.js";
import { annotationMode, offlineInteractive, runtimeAtoms } from "./state/context.js";
import {
  applicationState,
  setPresentationFailureReporter,
  whenApplicationRegionsPresented,
  whenWidgetsPresented,
  presentDocument,
  pageClaimedAtom,
  regionPresenter,
} from "./state/semantic-state.js";
import { announce } from "./transport/notifications.js";
import { hasObligationSource } from "./state/obligations/source.js";
import { answeredInWords } from "./records/obligations/model.js";
import { readObligations } from "./records/obligations/place.js";
import { createObligationView } from "./records/obligations/view.js";
import { watchPendingTraffic } from "./transport/traffic.js";
import { createCommandDispatch } from "./records/pending/dispatch.js";
import { widgetAnswered } from "./host/widget-state.js";
import { recordWidgetAction, takeBackWidgetAction } from "./host/widget-controller.js";
import { setMounted } from "./host/mounted.js";
import { deferredArrival } from "./readings/presentation.js";
import { viewsHost } from "./records/views.js";
import { readFile, saveFile } from "./host/file-api.js";
import { fetchConnection } from "./host/http-api.js";
import { generate } from "./host/llm-api.js";
import { createDelivery, deliverBookkeeping } from "./host/delivery.js";
import { createStateApplication } from "./host/state-application.js";
import { createStateFeed } from "./host/state-feed.js";
import { createSinceSeen } from "./host/since-seen.js";
import { draft } from "./records/draft-delivery.js";
import { alike } from "./records/drafts.js";
import { createWritingResume } from "./records/draft-resume.js";
import { createProjectionPresentation } from "./records/projection/presentation.js";
import { createUndo } from "./records/undo.js";
import { createDataProjection } from "./records/projection/data.js";
import { createThreadPresentation } from "./records/thread/presentation.js";
import { createThreadDestinations } from "./records/thread/destination.js";
import { createThreadActions } from "./records/thread/actions.js";
import { createReadTracking } from "./records/thread/read.js";
import { renderMarginThread, surfaceContext } from "./records/thread/inline.js";
import {
  createHeldReading,
  showHeld,
  showHeldReadings,
} from "./records/thread/held-news.js";
import {
  composeThread as openThreadComposer,
  datumAnchorFor,
  registerThreadSeat as registerSeat,
  releaseThreadSeats,
} from "./records/thread/surfaces.js";
import { declareThreadKeys, landInThread, landSent } from "./records/thread/landing.js";
import { threadList } from "./records/thread/state.js";
import {
  pendingPlacement,
  placedThread,
  readThreads as readPlacementThreads,
  threadsInSection,
  type ThreadRegion,
} from "./records/thread/placement.js";
import { currentLocationThreadId } from "./records/thread/focus.js";
import { createQueueActions } from "./state/queue-api.js";
import { isThreadEvent } from "./state/pending/model.js";
import {
  inventoryReading,
  createAnnotationInventory,
} from "./features/annotation-inventory.js";
import { createInlineContributions } from "./features/inline-contributions.js";
import {
  presentingContributions,
  registerContribution,
  watchContributions,
} from "./features/contributions.js";
import {
  refreshContributedCommands,
  setContributedCommands,
} from "./dom/keyboard/scopes.js";
import { createMarginBars } from "./features/margin-bars.js";
import { createAnchorTravel } from "./features/anchor-travel.js";
import {
  createVersionController,
  openedChangeAtom,
  selectedBaseAtom,
  type takeInitialDocument,
} from "./features/version.js";
import { createEngagement } from "./annotations/composing/engagement.js";
import { publishInputHint, wireInput } from "./annotations/composing/input.js";
import {
  composerDraft,
  composerOpenAtom,
  fabBar,
} from "./annotations/composing/selection.js";
import { createResponseSurface } from "./annotations/composing/surface.js";
import { createPassageSelection } from "./annotations/composing/capture.js";
import { createDrawingController } from "./annotations/composing/drawing.js";
import { createRegionCapture } from "./annotations/composing/region-capture.js";
import { createDrawingInk } from "./annotations/composing/drawing-ink.js";
import { createAim } from "./annotations/composing/aim.js";
import { createTargetPicker } from "./annotations/composing/target-picker.js";
import { createCurrentTarget } from "./annotations/composing/current-target.js";
import { createReactionController } from "./annotations/reactions.js";
import { createAnchorControls } from "./annotations/anchor-controls.js";
import { createAnchorPaint } from "./annotations/anchor-paint.js";
import { createDesignMode } from "./annotations/design.js";
import { ANNOTATIONS_TOGGLE } from "./annotations/annotation-layer.js";
import { createPageGeometry } from "./panel/page-geometry.js";
import { createFloatingPanel } from "./panel/floating-panel.js";
import { createPageMapDialog } from "./panel/page-map-dialog.js";
import { createQueueWalk } from "./panel/queue-walk.js";
import { createChangeWalk } from "./panel/change-walk.js";
import { createNavigation } from "./panel/navigation.js";
import { createGoToSequence } from "./panel/page-keys/go-to-sequence.js";
import { paintTouchControls } from "./panel/page-keys/touch-controls.js";
import { paintStatusContext } from "./panel/page-keys/status-context.js";
import { createCommandHints } from "./readings/key-badges/command-hints.js";
import { aimTargets, elementNamed } from "./readings/anchor-resolution.js";
import { settlementsWith } from "./readings/passages.js";
import { chromeRoot } from "./base/chrome.js";
import { focusDestination } from "./dom/focus.js";
import { retainUserIntent, type UserIntent } from "./dom/user-intent.js";
import { composedParentNode, under } from "./lib/shadow-tree.js";
import { sourceNodeById } from "./state/widget-output.js";
import { sourceSubtreeIds, type SourceElement } from "./readings/authored-tree.js";
import { paintCoreControls, paintedReaching } from "./dom/keyboard/control-keys.js";
import { paintCloseRequests } from "./dom/keyboard/close-requests.js";
import { reflectFirstScopes, reflectKeys } from "./dom/keyboard/scopes.js";
import { reportCarried, reportPageError } from "./transport/layer-client.js";
import type { Anchor, ContentVersion } from "../types/domain.js";
import type { DeliveryHandle } from "./records/pending/state.js";
import type { CreateComment } from "./records/thread/actions.js";
import type * as AnnotationOverlay from "./annotations/annotation-overlay/index.js";

type AnnotationRenderer = typeof AnnotationOverlay;

type ApplicationBootOptions = {
  initialDocument: ReturnType<typeof takeInitialDocument>;
  annotationRenderer: AnnotationRenderer | null;
};

let application: ReturnType<typeof createApplication> | null = null;

export function mountApplication(options: ApplicationBootOptions) {
  if (application) throw new Error("Leaf application mounted twice");
  const mounted = createApplication(options);
  application = mounted;
  return mounted;
}

function createApplication({
  initialDocument,
  annotationRenderer,
}: ApplicationBootOptions) {
  const overlaySelected = annotationMode === "overlay";
  const commandDispatch = createCommandDispatch();
  // A renderer's rejection reaches the coordinator after a paint may have reported it.
  setPresentationFailureReporter(reportCarried);
  documentRuntime.setDefectReporter((error, label) =>
    reportCarried(error, label ?? "runtime fiber failed"),
  );
  const { ledger, post } = commandDispatch;
  watchPendingTraffic(applicationState.select((root) => root.effective.sending));
  // The gestures this tab has sent that the log hasn't answered, and whether any
  // stands, read through `get`, or once with `readAtom`.
  const pendingEntries = (get: AtomRead) => get(runtimeAtoms.unresolved);
  const hasPending = (get: AtomRead) => pendingEntries(get).length > 0;

  let threadPresenter: ReturnType<typeof createThreadPresentation>;
  let threadDestinations: ReturnType<typeof createThreadDestinations>;
  let stateApplication: ReturnType<typeof createStateApplication> | undefined;
  let delivery: ReturnType<typeof createDelivery>;
  let feed: ReturnType<typeof createStateFeed>;
  let overlay: ReturnType<AnnotationRenderer["createMarginProjection"]> | undefined;
  let engagement: ReturnType<typeof createEngagement>;
  let pageMapDialog: ReturnType<typeof createPageMapDialog>;
  let items: ReturnType<typeof createObligationView>;
  let queueWalk: ReturnType<typeof createQueueWalk>;
  let floatingPanel: ReturnType<typeof createFloatingPanel>;
  let responseSurface: ReturnType<typeof createResponseSurface>;
  let reactions: ReturnType<typeof createReactionController>;
  let targets: ReturnType<typeof createTargetPicker>;
  let drawing: ReturnType<typeof createDrawingController>;
  let regionCapture: ReturnType<typeof createRegionCapture>;
  let aim: ReturnType<typeof createAim>;
  let pageGeometry: ReturnType<typeof createPageGeometry>;
  let writingResume: ReturnType<typeof createWritingResume>;

  let queuedInvalidation = false;
  const stateApplying = (get: AtomRead = readAtom) =>
    stateApplication?.isApplying(get) ?? false;

  // The destinations are built after the overlay, whose thread preview they take, and
  // the views built below before them hold this forwarder to open a thread.
  const openPageThread: ReturnType<
    typeof createThreadDestinations
  >["openPageThread"] = (...args) => threadDestinations.openPageThread(...args);

  // Retire the entries the ledger's lifecycle says wait only for release, once every
  // region that draws them has committed the reading that no longer does.
  const releasePending = async () => {
    const candidates = ledger.releasable();
    if (!candidates.length) return false;
    const attempts = new Set(candidates.map((entry) => entry.event.attempt));
    const stillCurrent = () =>
      ledger.releasable().some((entry) => attempts.has(entry.event.attempt));
    await Promise.all([
      whenWidgetsPresented([
        ...new Set(
          candidates.flatMap((entry) =>
            entry.event.kind === "action" ? [entry.event.widget] : [],
          ),
        ),
      ]),
      whenApplicationRegionsPresented(
        ["projection:chrome", "thread", "obligations"],
        stillCurrent,
      ),
    ]);
    // Waiting can cross a newer publication. Retire only the candidates selected
    // before the wait and only if their semantic settlement still permits release.
    const released = ledger
      .releasable()
      .filter((entry) => attempts.has(entry.event.attempt));
    // Widget updates and the thread, projection, and obligation owners have now committed
    // this surviving semantic reading; removing an accounted record is a semantic no-op,
    // and a key whose liveness read the record hears it leave through its own reading.
    if (!released.length) return false;
    ledger.release(released);
    return true;
  };

  const releasePendingSafely = (context: string) => {
    void releasePending().catch((error) => reportCarried(error, context));
  };

  // The document-wide pass. Every presenter claims its region now and paints the current
  // semantic root on the pass that follows, in the order state/semantic-state.js declares, so
  // a caller that changes what the page shows only has to say so — it names no renderer
  // and cannot leave one out. What comes back is the whole pass.
  //
  // A state application holds the pass: the reading it is presenting owns the retained
  // surfaces, and a second pass arriving mid-recovery would supersede the one restoring
  // them and leave the fault unaccounted. `flushQueuedInvalidation` runs the one it
  // collected once that reading is on the page.
  const invalidateDom = () => {
    if (stateApplying()) {
      queuedInvalidation = true;
      return Promise.resolve();
    }
    return presentDocument();
  };

  createProjectionPresentation();
  // A widget's drawn marks reach it through `projectMarked` (element-data.js).
  createDataProjection({ invalidateDom });

  const presentThread = () => threadPresenter.present();
  // A paint a caller waits for before it places a thread, or one for a change no state
  // the threads read carries, such as a widget's layout, owes only the threads.
  // The presentation coordinator has already reported any paint that failed, once, for
  // the region that owns it; this observes the rejection rather than accounting for the
  // same fault a second time.
  const refreshThread = () => presentThread().catch(() => undefined);

  // A draft's drawing put in place, null taking it off, and the page's ink repainted.
  const replaceDrawing: Parameters<
    typeof createDrawingController
  >[0]["replaceDrawing"] = (anchor, drawn) => {
    responseSurface.setDraftDrawing(anchor, drawn);
    drawingPaint.paint();
  };
  // A composer's own controls for the drawing its draft holds, which the drawing
  // controller answers, and its history's way of putting one back.
  const drawingEdits: Parameters<typeof createResponseSurface>[0]["drawingEdits"] = {
    target: (anchor) => drawing.target(anchor),
    undoStroke: (anchor) => drawing.undoStroke(anchor),
    remove: (anchor) => drawing.removeDrawing(anchor),
    replace: replaceDrawing,
  };

  const navigation = createNavigation({
    showDraft: (context) => writingResume.showDraft(context),
    threadDestinations: {
      openPageThread,
      threadAtCurrentLocation: (get, node) =>
        threadDestinations.threadAtCurrentLocation(get, node),
    },
  });

  // Every page marks its commented words, previews their threads under the pointer
  // and opens one on a press, whoever draws its margin.
  const anchorPaint = createAnchorPaint({
    rowThread: (under) => floatingPanel.hoveredThread(under) ?? null,
    threadRow: (id) => floatingPanel.threadRow(id) ?? null,
    marginThread: () => overlay?.pointedThread() ?? null,
  });
  const drawingPaint = createDrawingInk({
    drawings: () => [
      ...(annotationRenderer?.postedDrawings(threadList(readAtom)) ?? []),
      ...drawing.drawings(),
    ],
  });
  const designMode = createDesignMode({
    refreshAim: () => aim.refreshAim(),
    pageShifted: () => pageGeometry.pageShifted(),
    syncGeneral: () => floatingPanel.pageComment.sync(),
    composer: {
      showFab: (...args) => responseSurface.showFab(...args),
      openComposer: (...args) => responseSurface.openComposer(...args),
    },
    marginTargetAt: (...args) => overlay?.marginTargetAt(...args) ?? null,
  });
  aim = createAim({
    marginTargetAt: (...args) => overlay?.marginTargetAt(...args) ?? null,
    commentOnTarget: (...args) => responseSurface.commentOnTarget(...args),
    drawModeActive: (get) => drawing.drawModeActive(get),
    captureActive: (get) => regionCapture.active(get),
    designMode,
    targetPicker: {
      active: (get) => targets.choosing(get),
      choose: (...args) => targets.chooseTarget(...args),
    },
  });
  pageGeometry = createPageGeometry({
    refreshAnchorHover: anchorPaint.refreshHover,
    refreshAim: aim.refreshAim,
    shiftDrawings: drawingPaint.shifted,
    queueLegend: designMode.queueLegend,
    legendScrolled: designMode.legendScrolled,
    activeActionAnchor: () => responseSurface.fabAnchorAt(readAtom),
    refreshActionBar: () => responseSurface.refreshFab(),
    scheduleThreadPreviewPosition: () => overlay?.scheduleThreadPreviewPosition(),
    syncReactLayout: () => reactions.syncReactLayout(),
  });
  // A placement through the margin where it is mounted, which reveals a hidden row first,
  // with `focusDestination`'s arguments.
  const focusForNavigation: typeof focusDestination = (node, cause, options) =>
    overlay?.focusForNavigation
      ? overlay.focusForNavigation(node, cause, options)
      : focusDestination(node, cause, options);
  const anchorTravel = createAnchorTravel({
    refreshThread,
    focusForNavigation,
    threadFocusTarget: (id, options) =>
      threadDestinations.threadFocusTarget(id, options),
    clearFor: (destination, landed) =>
      floatingPanel.clearFor(destination, landed) ?? null,
  });
  declareThreadKeys((get) => threadDestinations.threadHere(get) ?? null);
  const anchorControls = createAnchorControls({
    commentOnTarget: (...args) => responseSurface.commentOnTarget(...args),
    openThread: openPageThread,
    invalidateThread: refreshThread,
  });

  // Where the user is in the chrome's thread views, a margin card or entry and the
  // panel's thread, which a live revision carries across a patch.
  const keepLocation =
    <T>(
      capture: () => T | null,
      restore: (snapshot: T, intent: UserIntent) => unknown,
    ) =>
    () => {
      const snapshot = capture();
      return snapshot !== null
        ? (intent: UserIntent) => restore(snapshot, intent)
        : null;
    };

  const version = createVersionController({
    initialDocument,
    openThread: (id, options) =>
      openPageThread(id, {
        reader: "standing",
        ...options,
        travel: false,
      }),
    refreshThread,
    midComposition: (...args) => engagement.midComposition(...args),
    hasPending,
    readAndApply: (...args) => feed.readAndApply(...args),
    syncLayout: () => pageGeometry.refreshLayout(),
    patchLocations: [
      keepLocation(
        () => floatingPanel.captureCurrentLocation(),
        (snapshot, intent) => floatingPanel.restoreCurrentLocation(snapshot, intent),
      ),
      keepLocation(
        () => overlay?.captureCurrentLocation() ?? null,
        (snapshot, intent) => overlay?.restoreCurrentLocation(snapshot, intent),
      ),
    ],
    captureObligationCurrentLocation: () => items.captureCurrentLocation(),
    restoreObligationCurrentLocation: (currentLocation) =>
      items.restoreCurrentLocation(currentLocation),
    versions: {
      press: () => floatingPanel.doors.versions.press(),
      shows: (get) => floatingPanel.doors.versions.shows(get),
      get scope() {
        return floatingPanel.doors.versions.scope;
      },
    },
  });

  engagement = createEngagement({
    hasPending,
    fabAnchorAt: () => responseSurface.fabAnchorAt(readAtom),
    targetPickerOpen: () => targets.targetPickerOpen(readAtom),
  });

  function afterEnqueue(entry: DeliveryHandle) {
    // Enqueue has already published and claimed its presentation, whose coordinator
    // reports any failed paint. The entry's answer describes the server's durable
    // decision, so a local announcement failure is reported here rather
    // than turning an accepted gesture into an apparent refusal, and it cannot strand
    // the gesture before transport or leave later sends behind an unanswered entry.
    try {
      // A reaction announces its own emoji and place as it is sent (records/thread/actions.js).
      if (isThreadEvent(entry.event) && !entry.event.emoji) announce("Message added");
      if (entry.event.kind === "edit") announce("Message edited");
    } catch (error) {
      reportPageError(error, "optimistic presentation");
    } finally {
      void delivery.drain();
    }
  }

  commandDispatch.mount({
    afterEnqueue,
    // A widget's gesture is announced by the name the widget gave it, the name its undo
    // is announced by too. The live region alone says it: the pick is drawn where the
    // user made it, and the margin's receipt says it was saved.
    named: (entry, says) => {
      undo.retainGesture(entry.event.attempt, { says });
      void entry.answer.then((admitted) => {
        if (admitted) announce(says);
      });
    },
    withdraw: (candidate) => undo.withdraw(candidate),
    answered: widgetAnswered,
  });

  const undo = createUndo({
    post,
    stateApplying,
    unaccountedGesture: engagement.unaccountedGesture,
    openThread: openPageThread,
    arrive: anchorTravel.arrive,
    resumeDraft: (context, route) => writingResume.resumeDraft(context, route),
  });

  // The one bookkeeping door (delivery.js): the page draws the versions read as it
  // sends them, and they stand read or unread again by whatever the answer says.
  const markRead = async (messages: ContentVersion[]) => {
    applicationState.markRead(messages);
    try {
      return await deliverBookkeeping({ kind: "read", messages }, receiveState);
    } finally {
      applicationState.settleMarkRead(messages);
    }
  };
  // The revision a visible tab showed, sent as the user leaves; the event door keeps a
  // send alive past its document (transport/layer-client.js, `postEvent`). Nothing draws it ahead
  // of the answer.
  createSinceSeen({
    markSeen: (revision) =>
      deliverBookkeeping({ kind: "seen", revision }, receiveState),
  });
  const read = createReadTracking({
    markRead,
    openThread: openPageThread,
  });

  const threadActions = createThreadActions({
    post,
    withdraw: undo.withdraw,
    open: openPageThread,
  });
  // A widget's `ThreadAction` (`kind: "start"`): posts the comment, then lands the user on the thread it
  // starts as a send from Leaf's own comment box does
  // (annotations/composing/selection.js): once the thread presentation draws it, with
  // the page left where it stands, and only while the user hasn't moved on.
  const startThread = (command: CreateComment) => {
    const intent = retainUserIntent();
    const started = threadActions.create(command);
    if (started)
      void refreshThread().then(() =>
        threadActions.open(started.key, {
          part: "thread",
          travel: false,
          intent,
        }),
      );
    return started;
  };
  const queueActions = createQueueActions({
    arrive: (item) => queueWalk.arriveAtItem(item),
  });
  // The bar's target, which the comment box's surface sets as its bar stands
  // (annotations/composing/surface.js, `fabAnchor`) and the thread presenter, made
  // before that surface, reads.
  const fabAnchor = createStateAtom<Anchor | null>(null, { equals: alike });
  const barTarget = (get: AtomRead) => get(fabAnchor.atom);
  // The anchor of an open box, not a bar that only names a target or offers reactions,
  // so a widget reading `readThreads(get).composing` follows the box opening and closing.
  const composingAnchor = (get: AtomRead) =>
    get(composerOpenAtom) ? barTarget(get) : null;
  const compositionSurface = {
    active: (get: AtomRead) => {
      const anchor = composingAnchor(get);
      return anchor ? { anchor, about: composerDraft(get).about } : null;
    },
    node: () => fabBar,
    open: (...args: Parameters<typeof responseSurface.commentOnTarget>) =>
      responseSurface.commentOnTarget(...args),
    outlet: (get: AtomRead = readAtom) => get(responseSurface.fabInlineOutlet),
    responseHome: () => responseSurface.fabResponseHome(),
    seat: (...args: Parameters<typeof responseSurface.seatFab>) =>
      responseSurface.seatFab(...args),
    restore: (...args: Parameters<typeof responseSurface.restoreFab>) =>
      responseSurface.restoreFab(...args),
    finishPlacement: () => responseSurface.finishPlacement(),
  };
  const replyView = {
    actions: threadActions,
    wireInput,
    landSent,
    landInThread,
  };
  const settlementView = {
    pendingEntries,
    actions: threadActions,
    undo,
  };
  const reactionView = {
    registerSurface: (...args: Parameters<typeof reactions.registerReactSurface>) =>
      reactions.registerReactSurface(...args),
    actions: threadActions,
  };
  const inlineView = {
    reply: replyView,
    settlement: settlementView,
    reaction: reactionView,
    read,
    openThread: openPageThread,
    // Where a promise's word in a message's head leads: its to-do's row in On <agent>.
    showTodo: (todo: Parameters<typeof floatingPanel.showTodo>[0]) =>
      floatingPanel.showTodo(todo),
  };
  const surfaceView = {
    ...inlineView,
    composition: compositionSurface,
  };

  const annotations = createAnnotationInventory({
    openThread: openPageThread,
    goToObligation: (record) => queueWalk.goToObligation(record),
    resumeDraft: (context, route) => writingResume.resumeDraft(context, route),
  });
  const inlineContributions = createInlineContributions(annotations);
  createMarginBars(annotations);
  // What the margin draws from of Leaf's, read through `get` (semantic-state.js,
  // `regionPresenter`): what the inventory collects from
  // (features/annotation-inventory.js, `inventoryReading`), where what the thread pass
  // decides about each thread reaches it; the context a card's thread draws by
  // (records/thread/inline.js, `surfaceContext`); the page's claim, which a thread's
  // heading reads while its title is on its way (records/thread/messages.js,
  // `threadHeadingWords`); and the settlements, which take words, and the room round
  // them, off the page. A draw reads each as it stands, as the reading does. The marks
  // the projection's chrome paints it reads from their nodes, once that region has
  // committed (`DOCUMENT_STAGES`).
  const annotationReading = (get: AtomRead) => ({
    ...inventoryReading(get),
    ...surfaceContext(get),
    pageClaimed: get(pageClaimedAtom),
    settled: settlementsWith(get),
  });
  type AnnotationReading = ReturnType<typeof annotationReading>;
  // Print hides contributed controls and cannot supply their visibility reading.
  // Refuse the annotation pass whole until the document returns to screen media.
  const onPaper = matchMedia("print");
  function refreshAnnotationInventory(reading: AnnotationReading) {
    if (onPaper.matches) return annotations.read();
    presentingContributions();
    inlineContributions.present();
    const entries = annotations.collect(reading);
    pageMapDialog.renderPageMapDialog(entries);
    return entries;
  }
  // The margin's annotations, which the margin's own geometry also redraws directly,
  // at once, from the reading as it stands, since what it puts the user on next must
  // stand when the call returns. `refresh()` redraws them once they have been drawn. A
  // contribution's change draws through the presenter instead (below).
  let annotationsDrawn = false;
  const paintAnnotations = (reading: AnnotationReading) => {
    annotationsDrawn = true;
    if (!onPaper.matches) overlay?.paint(refreshAnnotationInventory(reading));
  };
  const renderAnnotations = () => paintAnnotations(annotationReading(readAtom));
  renderAnnotations.refresh = () => {
    if (annotationsDrawn) renderAnnotations();
  };
  let marginPresentation: ReturnType<typeof regionPresenter> | null = null;
  const mountAnnotations = () => {
    const presentation = regionPresenter({
      region: "annotations",
      reading: annotationReading,
      paint: paintAnnotations,
    });
    marginPresentation = presentation;
    void presentation.present();
    // A pass on paper draws nothing, so the return to screen draws through the
    // presenter.
    onPaper.addEventListener("change", () => {
      if (!onPaper.matches) void presentation.present();
    });
    // A contribution's change draws through the annotations presenter, so a press
    // paints the margin once, on its presentation pass in the press's task. A landing
    // waits for the margin's own commit, not the whole pass, which a slow region's
    // paint, such as a package's thread reader, can hold past the frame.
    watchContributions(() => {
      const presentation = marginPresentation;
      if (!presentation) return;
      void presentation.present();
      return presentation.committed();
    });
  };
  overlay = annotationRenderer?.createMarginProjection({
    inventory: annotations,
    refreshInventory: () => refreshAnnotationInventory(annotationReading(readAtom)),
    renderAnnotations,
    openPageThread,
    returnToPage: () => threadDestinations.returnToPage(),
    designModeActive: designMode.active,
    pointerModeActive: () =>
      designMode.active() || drawing.drawModeActive() || regionCapture.active(),
    leavePageMap: (...args) => pageMapDialog.leavePageMap(...args),
    openPageMap: (...args) => pageMapDialog.openPageMap(...args),
    pageMapDialogContains: (...args) => pageMapDialog.pageMapDialogContains(...args),
    // A card draws its thread in the margin's paint, or as a gesture opens it, in the
    // context the margin's reading follows (`annotationReading`), so a change to it
    // draws the card again. The news it holds shows as the margin draws it again.
    renderMarginThread: (host, thread, outlets) =>
      renderMarginThread(
        host,
        thread,
        surfaceContext(readAtom),
        inlineView,
        outlets,
        () => marginPresentation?.present() ?? Promise.resolve(),
      ),
    marksFor: (id) => anchorPaint.marksFor(id),
    openInPanel: (id) => floatingPanel.openThread(id),
  });
  threadDestinations = createThreadDestinations({
    primaryPresentation: () => threadPresenter.primaryPresentation(),
    threadIdsAt: annotations.threadIdsAt,
    scrollToThread: anchorTravel.scrollToThread,
    revealThread: anchorTravel.revealThread,
    arrive: anchorTravel.arrive,
    ...(overlay ? { preview: overlay.threadPreview } : {}),
  });

  threadPresenter = createThreadPresentation({
    surfaceView,
    anchorPaint,
    anchorControls,
    drawingPaint,
    pageGeometry,
    readDraft: composerDraft,
    activeActionAnchor: barTarget,
    // Where a thread stands now, put up for a user carried there from a box a surface
    // stopped drawing: the surface drawing it, its margin card, or the floating panel.
    openThread: (id, options) =>
      threadDestinations.openPageThread(id, { ...options, travel: false }),
    // A native Tab visit outside a displaced row retains editing without taking focus.
    continueThread: (id, intent) =>
      threadDestinations.openPageThread(id, {
        part: "reply",
        focus: false,
        travel: false,
        scroll: false,
        intent,
      }),
    returnToPage: threadDestinations.returnToPage,
    // The thread a margin entry stands for, which a user on it goes on with when the
    // thread leaves the margin.
    threadAt: (node) => overlay?.entryThread(node ?? null) ?? null,
    travellingTo: anchorTravel.travellingTo,
    // The margin's own commit, which reply continuity waits for; before the margin
    // mounts there is nothing to wait for.
    marginCommitted: () => marginPresentation?.committed() ?? Promise.resolve(),
    read,
    onPrimaryChange: threadDestinations.cancelOpen,
  });
  const accountPending = (events: Parameters<typeof ledger.present>[0]) => {
    ledger.present(events);
    releasePendingSafely("receipt presentation");
  };

  const installedState = createStateApplication({
    prepareActivation: (state) => version.prepareActivation(state),
    accountPending,
  });

  stateApplication = installedState;

  const flushQueuedInvalidation = () => {
    if (!queuedInvalidation || stateApplying()) return Promise.resolve();
    queuedInvalidation = false;
    return invalidateDom();
  };
  const receiveState = (state: Parameters<typeof installedState.receiveState>[0]) =>
    installedState
      .receiveState(state)
      // External wakes read the latest semantic root, including local gestures made
      // while an accepted reading was still preparing its views.
      .finally(() => flushQueuedInvalidation().catch(() => undefined));

  delivery = createDelivery({
    ledger,
    applyAcceptedState: receiveState,
    settleRejected: async (entry, state) => {
      if (state)
        await receiveState(state).catch((error) =>
          reportCarried(error, "state in refused event response"),
        );
      let dependents: ReturnType<typeof ledger.refuse> = [];
      await installedState.runSerialized(async () => {
        dependents = ledger.refuse(entry);
        const prepared = invalidateDom();
        releasePendingSafely("rejected event presentation");
        await prepared;
      });
      return dependents;
    },
    settlementChanged: (entry, accepted) => {
      if (accepted) {
        // A poll can present the attempt before its POST answers. Retry after
        // ledger.accept; release itself waits for every owning presentation region
        // before undo and other semantic readers may observe the entry leave.
        releasePendingSafely("accepted event reconciliation");
        // In that ordering a gesture that is not an action leaves on accept rather
        // than with the reading that logged it, so this edge claims the document pass
        // that draws the page without it.
        if (!applicationState.entry(entry.event.attempt)) invalidateDom();
      }
    },
  });

  feed = createStateFeed({
    prepareActivation: (state) => version.prepareActivation(state),
    stateInHand: installedState.stateInHand,
    stateApplying,
    invalidateDom,
    receiveState,
  });

  const threadSurfaceCommands = {
    invalidate: invalidateDom,
    composition: compositionSurface,
  };
  const freezeAnchor = (
    anchor: import("../types/domain.js").Anchor,
  ): import("../types/domain.js").Anchor =>
    Object.freeze(
      Object.fromEntries(
        Object.entries(anchor).map(([key, value]) => [
          key,
          Array.isArray(value)
            ? Object.freeze([...value])
            : value && typeof value === "object"
              ? Object.freeze({ ...(value as Record<string, unknown>) })
              : value,
        ]),
      ),
    ) as import("../types/domain.js").Anchor;
  const outletInsideIds = (node: Element, ids: ReadonlySet<string>): boolean => {
    for (let cur: Node | null = node; cur; cur = composedParentNode(cur)) {
      if (cur instanceof Element && cur.id && ids.has(cur.id)) return true;
    }
    return false;
  };
  // The open comment box a widget's reading names (`composing`), read through `get`: the
  // box's state and where placement puts it.
  const readActiveComposition = (
    get: AtomRead,
    region?: ThreadRegion,
  ): import("./host/mounted.js").ActiveComposition | null => {
    const anchor = composingAnchor(get);
    if (!anchor) return null;
    const outlet = get(responseSurface.fabInlineOutlet);
    const home = compositionSurface.responseHome();
    const pending = pendingPlacement(get);
    const exact = pending?.status === "exact";
    if (region === undefined) {
      return Object.freeze({
        anchor: freezeAnchor(anchor),
        seated: Boolean(outlet && outlet !== home),
        exact,
      });
    }
    if (typeof region === "string" || "tag" in region) {
      const root =
        typeof region === "string"
          ? (sourceNodeById(get, region) as SourceElement | undefined)
          : region;
      const ids = root
        ? sourceSubtreeIds(root)
        : typeof region === "string" && region
          ? new Set([region])
          : null;
      if (!ids || !anchor.section || !ids.has(anchor.section)) return null;
      return Object.freeze({
        anchor: freezeAnchor(anchor),
        seated: Boolean(outlet && outlet !== home && outletInsideIds(outlet, ids)),
        exact,
      });
    }
    const matchesRegion =
      (region instanceof Element &&
        Boolean(region.id) &&
        anchor.section === region.id) ||
      Boolean(pending?.place && under(pending.place, region));
    if (!matchesRegion) return null;
    return Object.freeze({
      anchor: freezeAnchor(anchor),
      seated: Boolean(outlet && outlet !== home && under(outlet, region)),
      exact,
    });
  };
  // A widget's reading of the threads (threads.js, `readThreads`). Its lazy getters read
  // through the `get` it was made with, so a reading is kept only for that `get`, while
  // the threads it holds stand: repeated reads through one `get` give one object, and a
  // reader with another `get`, as the widget's next build of its `inputs` has, gets a
  // reading of its own.
  const pageReadings = new WeakMap<
    AtomRead,
    { page: object; reading: import("./host/mounted.js").PageThreadsReading }
  >();
  type CachedRegionReading = {
    phase: string;
    threads: readonly unknown[];
    reading: import("./host/mounted.js").RegionThreadsReading;
  };
  const regionReadings = new WeakMap<AtomRead, WeakMap<object, CachedRegionReading>>();
  const regionIdReadings = new WeakMap<AtomRead, Map<string, CachedRegionReading>>();
  function readThreadsWithComposing(
    get: AtomRead,
  ): import("./host/mounted.js").PageThreadsReading;
  function readThreadsWithComposing(
    get: AtomRead,
    region: ThreadRegion,
  ): import("./host/mounted.js").RegionThreadsReading;
  function readThreadsWithComposing(get: AtomRead, region?: ThreadRegion) {
    if (region === undefined) {
      const page = readPlacementThreads(get);
      const cached = pageReadings.get(get);
      if (cached?.page === page) return cached.reading;
      const reading: import("./host/mounted.js").PageThreadsReading = Object.freeze({
        phase: page.phase,
        threads: page.threads,
        get composing() {
          return readActiveComposition(get);
        },
        get commentable() {
          return !offlineInteractive;
        },
      });
      pageReadings.set(get, { page, reading });
      return reading;
    }
    const scoped = readPlacementThreads(get, region);
    let cached: CachedRegionReading | undefined;
    if (typeof region === "string") {
      cached = regionIdReadings.get(get)?.get(region);
    } else {
      cached = regionReadings.get(get)?.get(region);
    }
    if (cached && cached.phase === scoped.phase && cached.threads === scoped.threads)
      return cached.reading;
    const regionId =
      typeof region === "string"
        ? region
        : "tag" in region
          ? (region.attrs.id ?? "")
          : region instanceof Element
            ? region.id
            : "";
    const reading: import("./host/mounted.js").RegionThreadsReading = Object.freeze({
      phase: scoped.phase,
      threads: scoped.threads,
      get places() {
        return scoped.places;
      },
      get outdated() {
        const ids = new Set<string>();
        const sectionThreads = regionId ? threadsInSection(get, regionId) : [];
        for (const thread of [...sectionThreads, ...scoped.threads])
          if (placedThread(get, thread.id)?.status === "outdated") ids.add(thread.id);
        return ids;
      },
      get composing() {
        return readActiveComposition(get, region);
      },
      get commentable() {
        return !offlineInteractive && Boolean(regionId);
      },
    });
    const entry: CachedRegionReading = {
      phase: scoped.phase,
      threads: scoped.threads,
      reading,
    };
    if (typeof region === "string") {
      let byId = regionIdReadings.get(get);
      if (!byId) regionIdReadings.set(get, (byId = new Map()));
      byId.set(region, entry);
    } else {
      let regions = regionReadings.get(get);
      if (!regions) regionReadings.set(get, (regions = new WeakMap()));
      regions.set(region, entry);
    }
    return reading;
  }
  const composeThread = (owner: Element, datum?: string) =>
    openThreadComposer(owner, datum, threadSurfaceCommands);
  const registerThreadSeat = (
    owner: Element,
    seat: { outlet: Element; datum: string | null; hold: string | null },
  ) => registerSeat(owner, seat, threadSurfaceCommands);

  // Goes to an obligation by its id, which is also its row's on an On list: an
  // update's or a to-do's at its row's arrival, a question asked in words at its
  // message, and any other where the walk would.
  const openObligation = (id: string, from?: Element | null) => {
    const item = readObligations(readAtom).byId.get(id);
    if (!item) return Promise.resolve(false);
    if (hasObligationSource(item, "update") || hasObligationSource(item, "todo"))
      return queueActions.open(id);
    if (item.thread !== null && answeredInWords(item)) {
      showHeld(item.thread);
      return threadDestinations.openPageThread(item.message, {
        part: "message",
      });
    }
    return queueWalk.goToObligation(item, from);
  };

  if (offlineInteractive) applicationState.setHostAvailable(false);

  pageMapDialog = createPageMapDialog({
    inventory: annotations,
    activeInAnnotations: overlay?.pageMapActive,
    releaseAnnotations: overlay?.releaseForMap,
    annotationFocus: overlay?.mapFocusTarget,
  });

  // The control the user sees for `control`: the margin's copy of one it presents.
  const presentedControl = (control: Element) =>
    overlay?.presentedControl(control) ?? control;
  items = createObligationView({
    focusForNavigation,
    presentedControl,
    arrive: anchorTravel.arrive,
    openPageThread,
  });
  queueWalk = createQueueWalk({
    arriveAtRecord: items.arriveAtRecord,
    arriveAtThread: navigation.arriveAtThread,
    arrive: anchorTravel.arrive,
  });
  createChangeWalk();
  const commandHints = createCommandHints({
    presentedControl,
  });
  const currentTarget = createCurrentTarget({
    currentLocationIn: items.currentLocationIn,
  });

  floatingPanel = createFloatingPanel({
    pageSearchOpen: (get) => targets?.pageSearchOpen(get) ?? false,
    searchPageText: (value) => targets.search(value),
    read,
    threadActions,
    registerChromeThreadPresentation: threadPresenter.registerChromeThreadPresentation,
    obligations: { choicesOf: items.choicesOf },
    queueActions,
    onMe: queueWalk.onMe,
    withdraw: undo.withdraw,
    openThreadSubject: (id, options) =>
      threadDestinations.openThreadSubject(id, options),
    showsOnPage: (get, key) => threadDestinations.showsOnPage(get, key),
    // Resume writing is built once the thread destinations it reveals in stand.
    resumeDraft: (context) => writingResume.resumeDraft(context),
  });
  // The page's general comment box is the floating panel's field.
  const generalComment = floatingPanel.pageComment;
  const passageSelection = createPassageSelection({
    restore: anchorTravel.restoreSelection,
  });
  responseSurface = createResponseSurface({
    rememberSelection: passageSelection.remember,
    createPlacement: annotationRenderer?.createFloatingResponsePlacement,
    threadHere: (get) => threadDestinations.threadHere(get),
    threadAtCurrentLocation: (get) => threadDestinations.threadAtCurrentLocation(get),
    threadTarget: (get, id) => threadDestinations.threadTarget(get, id),
    currentTarget,
    markAt: anchorPaint.markAt,
    visualActionAnchor: anchorControls.visualActionAnchor,
    designModeActive: designMode.active,
    designTarget: designMode.target,
    openOnDesign: designMode.open,
    isReactArmed: () => reactions.isReactArmed(),
    reactionContextContains: (...args) =>
      Boolean(reactions.reactionContextContains(...args)),
    setReact: (...args) => reactions.setReact(...args),
    openPageThread,
    drawModeActive: () => drawing.drawModeActive(),
    captureActive: () => regionCapture.active(),
    refreshThread,
    dismissThreadView: () => overlay?.inlineThreadView.dismiss(),
    pageComment: generalComment,
    responseHome: overlaySelected ? chromeRoot : floatingPanel.responseHome,
    revealResponseHome: overlaySelected ? null : floatingPanel.revealResponse,
    createComment: (command) => threadActions.create(command)?.delivery ?? null,
    drawingEdits,
    fabAnchor,
  });
  reactions = createReactionController({
    watchMargin: annotations.watch,
    marginEntryChoices: overlay?.marginEntryChoices,
    marginEntryContextContains: overlay?.marginEntryContextContains,
    openMarginEntryOptions: overlay?.openMarginEntryOptions,
    designModeActive: designMode.active,
    response: responseSurface,
    currentTarget,
  });
  targets = createTargetPicker({
    commentOnTarget: responseSurface.commentOnTarget,
    updateFab: responseSurface.updateFab,
    readTargets: () => (designMode.active() ? designMode.targets() : aimTargets()),
    armChanged: () => aim.armChanged(),
    searchPanel: floatingPanel.searchPanel,
  });
  drawing = createDrawingController({
    refreshAim: aim.refreshAim,
    visibleTargets: targets.visibleTargets,
    anchoredDrawing: responseSurface.draftDrawing,
    heldDrawings: responseSurface.heldDrawings,
    openAnchoredDrawing: (anchor, drawn) =>
      responseSurface.openComposer(anchor, "", { drawing: drawn }),
    replaceDrawing,
    paintDrawings: drawingPaint.paint,
    shiftDrawingPaint: drawingPaint.shifted,
  });
  regionCapture = createRegionCapture({
    refreshCrosshair: aim.refreshCrosshair,
    visibleTargets: targets.visibleTargets,
    openComposerWithMedia: responseSurface.openComposerWithMedia,
  });

  writingResume = createWritingResume({
    arriveEditor: anchorTravel.arriveEditor,
  });
  const goToSequence = createGoToSequence({
    doors: floatingPanel.doors,
    heldByStance: floatingPanel.heldByStance,
    openPageMap: (...args) => pageMapDialog.openPageMap(...args),
    directDestinations: () => [
      writingResume.command,
      passageSelection.command,
      navigation.alignTop,
      read.firstUnreadCommand,
      version.PICKER,
      ANNOTATIONS_TOGGLE,
      responseSurface.pageCommentCommand,
    ],
    marginEntries: overlay ?? null,
    stepReading: navigation.stepReading,
  });

  const liveRepaintPainters = [
    // Head: reflect newly registered scopes before any register reader runs.
    reflectFirstScopes,
    // Current location, margin selection, touch stand-ins, close requests and status.
    items.markHere,
    () => anchorPaint.paintCurrentLocation(),
    () =>
      overlay?.paintSelectedMarginEntries([
        { kind: "on-me", target: items.currentLocationIn(readAtom) },
        {
          kind: "comment",
          target: placedThread(readAtom, currentLocationThreadId())?.place ?? null,
        },
      ]),
    paintTouchControls,
    paintCloseRequests,
    () => paintStatusContext(goToSequence.goToStatus),
    // Contextual entry hints and resting comment box.
    () => publishInputHint(responseSurface.commentHint()),
    responseSurface.restFab,
    // Key chips and control bindings. The page-wide key reflection runs once every
    // scope this pass projects stands, so the hints and the controls' shortcuts paint
    // the buttons it claims and none it releases, from one reading of the keys, and
    // again at the tail for the buttons the controls' shortcuts name.
    goToSequence.paintGoToHints,
    targets.paintTargetPickerHints,
    reflectKeys,
    () => {
      const reaching = paintedReaching();
      commandHints.paint(reaching);
      paintCoreControls(reaching);
    },
    reflectKeys,
  ];
  const offlineRepaintPainters = [
    reflectFirstScopes,
    paintCloseRequests,
    () => publishInputHint(responseSurface.commentHint()),
    reflectKeys,
    () => paintCoreControls(paintedReaching()),
    reflectKeys,
  ];

  const hasPageState = (get: AtomRead) =>
    Boolean(
      responseSurface.fabAnchorAt(get) ||
      designMode.active(get) ||
      drawing.drawModeActive(get) ||
      get(openedChangeAtom) ||
      get(selectedBaseAtom) ||
      overlay?.optionsRung(get),
    );

  setMounted({
    offlineInteractive,
    navigateToDatum: anchorTravel.navigateToDatum,
    openObligation,
    nextObligation: ({ within, from }) => {
      const region = elementNamed(readAtom, within, from);
      return region ? queueWalk.nextWithin({ within: region }) : Promise.resolve(false);
    },
    openThread: threadActions.open,
    startThread,
    postComment: threadActions.create,
    threadActions,
    readThreads: readThreadsWithComposing,
    composeThread,
    datumAnchorFor,
    registerThreadSeat,
    releaseThreadSeats,
    dispatchWidget: commandDispatch.dispatchWidget,
    recordWidgetAction,
    takeBackWidgetAction,
    invalidateDom,
    flushMarginLayout: overlay?.flushLayout,
    registerThreadPresentation: threadPresenter.registerThreadPresentation,
    wireInput,
    createHeldReading,
    showHeldReadings,
    generate,
    fetchConnection,
    readFile,
    saveFile,
    draft,
    deferredArrival,
    views: viewsHost,
    registerContribution,
    setContributedCommands,
    refreshContributedCommands,
    reportPageError,
  });

  return {
    post,
    withdraw: undo.withdraw,
    overlay,
    threadDestinations,
    mountAnnotations,
    mountRead: read.mount,
    presentThread,
    startFeed: feed.startFeed,
    version,
    floatingPanel,
    responseSurface,
    reactions,
    targets,
    drawing,
    aim,
    anchorPaint,
    anchorControls,
    pageGeometry,
    pageMapDialog,
    items,
    commandHints,
    designMode,
    drawingPaint,
    anchorTravel,
    writingResume,
    goToSequence,
    liveRepaintPainters,
    offlineRepaintPainters,
    hasPageState,
  };
}
