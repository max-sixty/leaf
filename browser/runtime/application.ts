/* Private top-layer composition root for browser state, optimistic work, presentation,
   and collaborating runtime owners.

   Importing this module is inert. leaf.js supplies the initial document snapshot and
   optional dynamically imported annotation overlay once, makes the application, and
   mounts the document's root with the application's Layer, which starts the page once
   it has drawn it (page-startup.js). Runtime owners
   and the public widget facade reach the mounted application through Effect services:
   host/app-services.js's, and the page's thread acts (records/thread/actions.js,
   `ThreadActions`).

   It makes every owner before the document's root draws, the chrome's controllers
   among them. Its Layer (`layer`) holds what each owner hears, such as the document's
   events and the keys it offers, in the root's scope, and gives each controller a
   Layer reaches as a service (`ResponseSurface`, `SelectMode`, `OnListWalk`,
   `GoToSequence`, `Reactions`); a port a lower module names, such as
   `CommandHintsHost`, it fills from the controllers themselves. Work an owner does on
   what a view draws binds where the view mounts, as the floating panel binds to its box
   (panel/panel-host.js, `PanelHost`). Owners that act through one another are made in
   one order and reach those made after them through closures. Each such cycle stands
   for a fact the two share, which a redesign would make state both read:
   - the floating panel and the comment surface (`commentOnTarget`; `pageComment`,
     `revealResponse`): where the comment box stands, and the page field's opening;
   - the floating panel and select mode (`searchPageText`, `pageSearchOpen`;
     `searchPanel`): the page search's opening and words (state/page-search.js);
   - the comment surface and the reactions (`setReact`, `isReactArmed`; `response`):
     whether reactions stand armed on the box's target;
   - the comment surface and drawing (`drawingEdits`; `draftDrawing`,
     `openAnchoredDrawing`): the draft's drawing;
   - the aim with select mode, drawing and Design mode, and page geometry with Design
     mode (`refreshAim`, `pageShifted`; `selectMode`, `drawModeActive`,
     `designMode`): the page mode standing (dom/page-modes.js);
   - anchor travel, the thread destinations and the thread presentation
     (`threadFocusTarget`; `scrollToThread`, `revealThread`, `arrive`;
     `primaryPresentation`, `primaryChanged`): a thread's opening and where it is drawn
     (records/thread/destination.js), with travel's landing issued as a Command;
   - anchor travel and the floating panel, through Resume writing and the On Me walk
     (`clearFor`; `arriveEditor`, `arrive`): where travel lands, which the panel gives
     way to;
   - the margin's overlay and the floating panel (`openInPanel`; the panel's Show on
     page through the destinations): the choice of threads in the panel
     (records/thread/threads-in-panel.js) and the thread's opening.

   TODO(2026-12-06): Consolidate `mountChrome` roots and chrome custom elements
   (`LeafText`) into one chrome root, and retire
   `AtomRead`, `dom/focus.ts` and `dom/keyboard/`. */
import { AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { readAtom, type AtomRead } from "./base/state-atom.js";
import { nextRender } from "./lib/frame-pass.js";
import { annotationMode, offlineInteractive, runtimeAtoms } from "./state/context.js";
import { applicationState } from "./state/semantic-state.js";
import { Notifications } from "./transport/notifications.js";
import { isTask, questionScope } from "./state/work/source.js";
import { answeredInWords } from "./records/questions/model.js";
import { readWork } from "./records/work/place.js";
import { createQuestionView, stampQuestionHere } from "./records/questions/view.js";
import { Traffic } from "./transport/traffic.js";
import { createCommandDispatch } from "./records/pending/dispatch.js";
import { CommandDispatch, MarginLayout, PageNavigation } from "./host/app-services.js";
import { getService } from "./base/document-context.js";
import { Delivery } from "./host/delivery.js";
import { StateApplication } from "./host/state-application.js";
import { StateFeed } from "./host/state-feed.js";
import { sinceSeenLayer } from "./host/since-seen.js";
import { refuseData } from "./host/widget-seat.js";
import { createWritingResume } from "./records/draft-resume.js";
import { projectionStamp } from "./records/projection/presentation.js";
import { createUndo } from "./records/undo.js";
import { walkPublication } from "./records/walk-position.js";
import { createDataProjection } from "./records/projection/data.js";
import { AnchorPlacement, placeAgain } from "./records/thread/anchor-placement.js";
import { openThreadLayer } from "./host/leaf-services.js";
import { createThreadPresentation } from "./records/thread/presentation.js";
import { endGoneReplies } from "./records/thread/replies.js";
import { createThreadDestinations } from "./records/thread/destination.js";
import {
  createThreadActions,
  ThreadActions,
  type ActiveComposition,
  type PageThreadsReading,
  type RegionThreadsReading,
} from "./records/thread/actions.js";
import { createReadTracking } from "./records/thread/read.js";
import { showHeld } from "./records/thread/held-news.js";
import { composeThread as composeThreadAt } from "./records/thread/surfaces.js";
import { landInThread, landSent } from "./records/thread/landing.js";
import { standThreadsAt } from "./records/thread/thread-keys.js";
import {
  nodeInRegion,
  pendingPlacement,
  placedThread,
  readThreads as readPlacementThreads,
  threadsInSection,
  type ThreadRegion,
} from "./records/thread/placement.js";
import { createOnListActions } from "./state/on-list-api.js";
import { isThreadEvent } from "./state/pending/model.js";
import {
  annotationInventory,
  createItemActs,
} from "./features/annotation-inventory.js";
import { contributionEntries } from "./features/contributions.js";
import { createAnchorTravel } from "./features/anchor-travel.js";
import {
  createVersionController,
  type takeInitialDocument,
} from "./features/version.js";
import { createEngagement } from "./annotations/composing/engagement.js";
import {
  boxAnchor,
  CommentBox,
  commentSeatAtom,
  anchoredCommentBoxDraft,
  anchoredCommentBoxOpen,
  pendingAnchor,
} from "./annotations/composing/anchored-comment-box.js";
import {
  createResponseSurface,
  ResponseSurface,
  showWhereCommentGoes,
} from "./annotations/composing/surface.js";
import { createPassageSelection } from "./annotations/composing/capture.js";
import { createDrawingController } from "./annotations/composing/drawing.js";
import { CapturePage, captureStands } from "./annotations/composing/capture-area.js";
import { pointerClaimLayer } from "./annotations/composing/pointer-claim.js";
import { createAim } from "./annotations/composing/aim.js";
import {
  createSelectMode,
  pickerLayer,
  searchLayer,
  SelectMode,
} from "./annotations/composing/select-mode.js";
import {
  createReactionController,
  marginReactionsLayer,
  Reactions,
} from "./annotations/reactions.js";
import {
  visualActionAnchor,
  visualActionsLayer,
} from "./annotations/visual-actions.js";
import { CommentMarkSurface, commentMarksLayer } from "./annotations/comment-marks.js";
import { createDesignMode } from "./annotations/design.js";
import { revealOnShrink } from "./readings/off-flow.js";
import { createPageGeometry } from "./panel/page-geometry.js";
import { createFloatingPanel } from "./panel/floating-panel.js";
import { panelControllerLayer } from "./panel/panel-host.js";
import {
  openPageMap,
  pageMapDialogContains,
  pageMapRow,
  pressMapItemLayer,
} from "./panel/page-map-dialog.js";
import { createOnListWalk, OnListWalk, walkOnMeLayer } from "./panel/on-list-walk.js";
import { changeWalkLayer } from "./panel/change-walk.js";
import { createNavigation } from "./panel/navigation.js";
import {
  createGoToSequence,
  GoToSequence,
  goToLayer,
} from "./panel/page-keys/go-to-sequence.js";
import { commandReferenceDoors } from "./panel/page-keys/command-reference.js";
import { touchControlsLayer } from "./panel/page-keys/touch-controls.js";
import { CommandHintsHost } from "./readings/key-badges/command-hints.js";
import { aimTargets, elementNamed } from "./readings/anchor-resolution.js";
import { drawingOf, drawnWidget } from "./readings/references.js";
import { elementById } from "./readings/passages.js";
import { declareContainerScope } from "./dom/keyboard/key-location.js";
import { focusDestination } from "./dom/focus.js";
import { declareReading } from "./dom/focus-layers.js";
import { landingPlace } from "./readings/reading-place.js";
import { PageModeSurfaces } from "./dom/page-modes.js";
import { retainUserIntent, type UserIntent } from "./dom/user-intent.js";
import { readPageSourceIndex, type WidgetIdentity } from "./state/widget-output.js";
import { sourceParentsOf, type SourceElement } from "./state/page-source.js";
import { ServerClient, type CompletedState } from "./transport/server-client.js";
import type { ContentVersion } from "../types/domain.js";
// Leaf's text field, the editor every comment box draws (records/comment-field.js).
import "./annotations/composing/text-field.js";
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
  const { ledger, post } = commandDispatch;
  const trafficWatchLayer = Layer.effectDiscard(
    Effect.gen(function* () {
      const traffic = yield* Traffic;
      const stop = traffic.watchPending(
        applicationState.select((root) => root.effective.sending),
      );
      yield* Effect.addFinalizer(() => Effect.sync(stop));
    }),
  );
  // The gestures this tab has sent that the log hasn't answered, and whether any
  // stands, read through `get`, or once with `readAtom`.
  const pendingEntries = (get: AtomRead) => get(runtimeAtoms.unresolved);
  const hasPending = (get: AtomRead) => pendingEntries(get).length > 0;

  let threadPresenter: ReturnType<typeof createThreadPresentation>;
  let threadDestinations: ReturnType<typeof createThreadDestinations>;
  let overlay: ReturnType<AnnotationRenderer["createMarginProjection"]> | undefined;
  let engagement: ReturnType<typeof createEngagement>;
  let items: ReturnType<typeof createQuestionView>;
  let onListWalk: ReturnType<typeof createOnListWalk>;
  let floatingPanel: ReturnType<typeof createFloatingPanel>;
  let responseSurface: ReturnType<typeof createResponseSurface>;
  let reactions: ReturnType<typeof createReactionController>;
  let targets: ReturnType<typeof createSelectMode>;
  let drawing: ReturnType<typeof createDrawingController>;
  let aim: ReturnType<typeof createAim>;
  let pageGeometry: ReturnType<typeof createPageGeometry>;
  let writingResume: ReturnType<typeof createWritingResume>;

  // The destinations are built after the overlay, whose thread preview they take, and
  // the views built below before them hold this forwarder to open a thread.
  const openPageThread: ReturnType<
    typeof createThreadDestinations
  >["openPageThread"] = (...args) => threadDestinations.openPageThread(...args);

  const dataProjectionLayer = createDataProjection({ placeAgain, refuse: refuseData });

  // A draft's drawing put in place, null taking it off.
  const replaceDrawing: Parameters<
    typeof createDrawingController
  >[0]["replaceDrawing"] = (anchor, drawn) =>
    responseSurface.setDraftDrawing(anchor, drawn);
  // An anchored comment box's own controls for the drawing its draft holds, which the drawing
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

  const designMode = createDesignMode({
    refreshAim: () => aim.refreshAim(),
    pageShifted: () => pageGeometry.pageShifted(),
    anchoredCommentBox: {
      showBox: (...args) => responseSurface.showBox(...args),
      openAnchoredCommentBox: (...args) =>
        responseSurface.openAnchoredCommentBox(...args),
    },
    marginTargetAt: (...args) => overlay?.marginTargetAt(...args) ?? null,
  });
  aim = createAim({
    marginTargetAt: (...args) => overlay?.marginTargetAt(...args) ?? null,
    commentOnTarget: (...args) => responseSurface.commentOnTarget(...args),
    drawModeActive: (get) => drawing.drawModeActive(get),
    captureActive: captureStands,
    designMode,
    selectMode: {
      active: (get) => targets.choosing(get),
      choose: (...args) => targets.chooseTarget(...args),
    },
  });
  pageGeometry = createPageGeometry({
    refreshAim: aim.refreshAim,
    activeActionAnchor: () => responseSurface.boxAnchorAt(readAtom),
    refreshBox: () => responseSurface.refreshBox(),
    scheduleMarginCardPosition: () => overlay?.scheduleMarginCardPosition(),
    reactArmed: () => reactions.isReactArmed(),
  });
  // A placement through the margin where it is mounted, which reveals a hidden row first,
  // with `focusDestination`'s arguments.
  const focusForNavigation: typeof focusDestination = (node, cause, options) =>
    overlay?.focusForNavigation
      ? overlay.focusForNavigation(node, cause, options)
      : focusDestination(node, cause, options);
  const anchorTravel = createAnchorTravel({
    focusForNavigation,
    threadFocusTarget: (id, options) =>
      threadDestinations.threadFocusTarget(id, options),
    clearFor: (destination, landed) =>
      floatingPanel.clearFor(destination, landed) ?? null,
  });
  standThreadsAt((get) => threadDestinations.threadHere(get) ?? null);
  // Where a landing in the document goes, which is version continuity's reading of what
  // is on screen.
  declareReading(landingPlace);
  declareContainerScope((get, container) => {
    const held = readWork(get, container).all;
    return held.length === 1 ? questionScope(held[0]!.id) : null;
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
    midComposition: (...args) => engagement.midComposition(...args),
    hasPending,
    readAndApply: (...args) => getService(StateFeed).readAndApply(...args),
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
    captureQuestionCurrentLocation: () => items.captureCurrentLocation(),
    restoreQuestionCurrentLocation: (currentLocation) =>
      items.restoreCurrentLocation(currentLocation),
    versionsShown: (get) => floatingPanel.doors.versions.shows(get),
  });

  engagement = createEngagement({
    boxAnchorAt: () => responseSurface.boxAnchorAt(readAtom),
    selectModeOpen: () => targets.selectModeOpen(readAtom),
  });

  function afterEnqueue(entry: DeliveryHandle) {
    // Enqueue has already published and claimed its presentation, whose coordinator
    // reports any failed paint. The entry's answer describes the server's durable
    // decision, so a local announcement failure is reported here rather
    // than turning an accepted gesture into an apparent refusal, and it cannot strand
    // the gesture before transport or leave later sends behind an unanswered entry.
    try {
      // A reaction announces its own emoji and place as it is sent (records/thread/actions.js).
      if (isThreadEvent(entry.event) && !entry.event.emoji)
        getService(Notifications).announce("Message added");
      if (entry.event.kind === "edit")
        getService(Notifications).announce("Message edited");
    } catch (error) {
      getService(ServerClient).reportPageError(error, "optimistic presentation");
    } finally {
      getService(Delivery).drain();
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
        if (admitted) getService(Notifications).announce(says);
      });
    },
    withdraw: (candidate) => undo.withdraw(candidate),
  });

  const undo = createUndo({
    post,
    openThread: openPageThread,
    arrive: anchorTravel.arrive,
    resumeDraft: (context, route) => writingResume.resumeDraft(context, route),
  });

  // The one bookkeeping door (delivery.js): the page draws the versions read as it
  // sends them, and they stand read or unread again by whatever the answer says.
  const markRead = async (messages: ContentVersion[]) => {
    applicationState.markRead(messages);
    try {
      return await getService(Delivery).deliverBookkeeping(
        { kind: "read", messages },
        receiveState,
      );
    } finally {
      applicationState.settleMarkRead(messages);
    }
  };
  // The revision a visible tab showed, sent as the user leaves; the event door keeps a
  // send alive past its document (transport/server-client.js, `postEvent`). Nothing draws it ahead
  // of the answer.
  const appSinceSeenLayer = sinceSeenLayer({
    markSeen: (revision) =>
      getService(Delivery).deliverBookkeeping({ kind: "seen", revision }, receiveState),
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
  // (annotations/composing/selection.js), with the page left where it stands, and only
  // while the user hasn't moved on.
  const startThread = (command: CreateComment) => {
    const intent = retainUserIntent();
    const started = threadActions.create(command);
    if (started)
      void threadActions.open(started.key, {
        part: "thread",
        travel: false,
        intent,
      });
    return started;
  };
  const onListActions = createOnListActions({
    arrive: (item) => onListWalk.arriveAtItem(item),
  });
  // The anchor of an open box, not a box that only names a target or offers reactions,
  // so a widget reading `readThreads(get).composing` follows the box opening and closing.
  const composingAnchor = (get: AtomRead) =>
    get(anchoredCommentBoxOpen.atom) ? boxAnchor(get) : null;
  const compositionSurface = {
    active: (get: AtomRead) => {
      const anchor = composingAnchor(get);
      return anchor ? { anchor, about: anchoredCommentBoxDraft(get).about } : null;
    },
    open: (...args: Parameters<typeof responseSurface.commentOnTarget>) =>
      responseSurface.commentOnTarget(...args),
    // The outlet the open box stands in, by the id its element wears.
    outlet: (get: AtomRead) => get(commentSeatAtom)?.outlet ?? null,
  };
  const replyView = {
    actions: threadActions,
    landSent,
    landInThread,
  };
  const resolutionView = {
    pendingEntries,
    actions: threadActions,
    undo,
  };
  const reactionView = { actions: threadActions };
  const inlineView = {
    reply: replyView,
    resolution: resolutionView,
    reaction: reactionView,
    read,
    openThread: openPageThread,
    // Where an own task's word in a message's head leads: its row in On <agent>.
    showTask: (task: Parameters<typeof floatingPanel.showTask>[0]) =>
      floatingPanel.showTask(task),
  };
  const surfaceView = {
    ...inlineView,
    composition: compositionSurface,
  };

  const annotations = annotationInventory;
  // A press on an item of the inventory, in the margin or the Page Map, runs the act it
  // carries through the owners that do it.
  const actOn = createItemActs({
    openThread: openPageThread,
    goToQuestion: (record) => onListWalk.goToQuestion(record),
    resumeDraft: (context, route) => writingResume.resumeDraft(context, route),
  });
  overlay = annotationRenderer?.createMarginProjection({
    inventory: annotations,
    act: actOn,
    openPageThread,
    designModeActive: designMode.active,
    pointerModeActive: () =>
      designMode.active() || drawing.drawModeActive() || captureStands(),
    openPageMap,
    pageMapDialogContains,
    marksFor: (id) => getService(CommentMarkSurface).marksFor(id),
    openInPanel: (id) => floatingPanel.openThread(id),
    // The thread destinations are built once the margin's card they read stands.
    drawn: (get) => threadDestinations.drawn(get),
    opening: {
      record: (id, reader) => threadDestinations.record(id, reader),
      advance: (from, to) => threadDestinations.advance(from, to),
      release: (key) => threadDestinations.release(key),
    },
    // The reactions are made with the chrome's controllers, after the margin they
    // stand in.
    yieldReactions: () => reactions.putAway(false),
  });
  threadDestinations = createThreadDestinations({
    primaryPresentation: () => threadPresenter.primaryPresentation(),
    threadIdsAt: annotations.threadIdsAt,
    scrollToThread: anchorTravel.scrollToThread,
    revealThread: anchorTravel.revealThread,
    arrive: anchorTravel.arrive,
    travellingTo: anchorTravel.travellingTo,
    ...(overlay ? { preview: overlay.marginCard } : {}),
  });

  threadPresenter = createThreadPresentation({
    surfaceView,
    onPrimaryChange: () => threadDestinations.primaryChanged(),
  });
  // A gesture the log has answered, by logging or refusing it, keeps its thread gestured
  // until the page has drawn the answer, so no place of the thread takes the gesture's
  // own logged words for news to hold back (records/thread/held-news.js). Every surface
  // draws a reading before the frame that shows it, a card measuring what it drew a
  // flush after drawing it (records/thread/card.js, `Measured`) and a package's reader
  // painting its parts after the document's root has drawn, so the gesture leaves with
  // that frame, as the document root's hold on the user's place does
  // (readings/user-place.js, `ReadingPlace`).
  const drawnAnswers = (attempts: readonly string[]) => {
    if (attempts.length) nextRender(() => applicationState.markDrawn(attempts));
  };
  const stateApplicationLayer = StateApplication.layer({
    prepareActivation: (state) => version.prepareActivation(state),
    accountPending: (events) => drawnAnswers(ledger.present(events)),
  });

  const receiveState = (state: CompletedState) =>
    getService(StateApplication).receiveState(state);

  const deliveryLayer = Delivery.layer({
    ledger,
    applyAcceptedState: receiveState,
    settleRejected: async (entry, state, cover) => {
      if (state)
        await receiveState(state).catch((error) =>
          getService(ServerClient).reportCarried(
            error,
            "state in refused event response",
          ),
        );
      return getService(StateApplication).runSerialized(async () => {
        const dependents = ledger.refuse(entry, cover);
        drawnAnswers([
          entry.event.attempt,
          ...dependents.map(({ attempt }) => attempt),
        ]);
        return dependents;
      });
    },
  });

  const stateFeedLayer = StateFeed.layer({
    prepareActivation: (state) => version.prepareActivation(state),
    receiveState,
  }).pipe(Layer.provideMerge(stateApplicationLayer));

  const threadSurfaceCommands = { composition: compositionSurface };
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
  // The open comment box a widget's reading names (`composing`), read through `get`: the
  // box's state and where placement puts it.
  const sourceSectionInRegion = (
    get: AtomRead,
    section: string | null | undefined,
    region: ThreadRegion,
  ): boolean => {
    if (!section) return false;
    if (typeof region === "string") {
      if (section === region) return true;
    } else if ("tag" in region) {
      if (region.attrs.id === section) return true;
    } else {
      return region instanceof Element && region.id === section;
    }
    const index = readPageSourceIndex(get);
    const parents = sourceParentsOf(index);
    for (
      let cur = index.get(section) as SourceElement | undefined;
      cur;
      cur = parents.get(cur)
    ) {
      if (typeof region === "string" ? cur.attrs.id === region : cur === region)
        return true;
    }
    return false;
  };
  const readActiveComposition = (
    get: AtomRead,
    region?: ThreadRegion,
  ): ActiveComposition | null => {
    const anchor = composingAnchor(get);
    if (!anchor) return null;
    const seat = get(commentSeatAtom);
    const pending = pendingPlacement(get);
    const exact = pending?.status === "exact";
    if (region === undefined) {
      return Object.freeze({
        anchor: freezeAnchor(anchor),
        seated: seat !== null,
        exact,
      });
    }
    const matchesRegion =
      sourceSectionInRegion(get, anchor.element, region) ||
      Boolean(pending?.place && nodeInRegion(pending.place, region));
    if (!matchesRegion) return null;
    const outlet = seat && elementById(seat.outlet);
    return Object.freeze({
      anchor: freezeAnchor(anchor),
      seated: Boolean(outlet && nodeInRegion(outlet, region)),
      exact,
    });
  };
  // A widget's reading of the threads (threads.js, `readThreads`), made anew at each
  // read. Its lazy getters read through the `get` it was made with, so a widget's
  // `inputs` follows only what it reads of them.
  function readThreadsWithComposing(get: AtomRead): PageThreadsReading;
  function readThreadsWithComposing(
    get: AtomRead,
    region: ThreadRegion,
  ): RegionThreadsReading;
  function readThreadsWithComposing(get: AtomRead, region?: ThreadRegion) {
    if (region === undefined) {
      const page = readPlacementThreads(get);
      return Object.freeze({
        phase: page.phase,
        threads: page.threads,
        get composing() {
          return readActiveComposition(get);
        },
        get commentable() {
          return !offlineInteractive;
        },
      }) satisfies PageThreadsReading;
    }
    const scoped = readPlacementThreads(get, region);
    const regionId =
      typeof region === "string"
        ? region
        : "tag" in region
          ? (region.attrs.id ?? "")
          : region instanceof Element
            ? region.id
            : "";
    return Object.freeze({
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
        return !offlineInteractive && readPageSourceIndex(get).has(regionId);
      },
    }) satisfies RegionThreadsReading;
  }
  const composeThread = (caller: WidgetIdentity, datum?: string) =>
    composeThreadAt(caller, datum, threadSurfaceCommands);
  const pressMark = (widget: string) => overlay?.marginCard.pressMark(widget) ?? false;

  // Goes to a question or task by its id, which is also its row's on an On list: a
  // task at its row's arrival, a question asked in words at its message, and any other
  // where the walk would, from the widget that asks (`caller`).
  const openWork = (id: string, caller: WidgetIdentity) => {
    const item = readWork(readAtom).byId.get(id);
    if (!item) return Promise.resolve(false);
    if (isTask(item)) return onListActions.open(id);
    if (item.thread !== null && answeredInWords(item)) {
      showHeld(item.thread);
      return threadDestinations.openPageThread(item.message, {
        part: "message",
      });
    }
    return onListWalk.goToQuestion(item, drawnWidget(caller));
  };

  if (offlineInteractive) applicationState.setHostAvailable(false);

  // The chrome's controllers, made before the document's root draws. Each acts on what
  // its view draws once the view stands: the floating panel binds to its box as the box
  // mounts (panel/panel-host.js, `PanelHost`).
  items = createQuestionView({
    focusForNavigation,
    arrive: anchorTravel.arrive,
    openPageThread,
    // The controls that act for a widget where a surface shows them now: each action
    // its contributions offer, as the margin's Accept and Reject for a suggestion.
    sourceControls: (source) =>
      [...contributionEntries()].flatMap((offered) =>
        offered.source() === source
          ? offered.reading.entries.flatMap((entry) =>
              entry.behavior === "status"
                ? []
                : (offered.registration.control(entry.key, null, true) ?? []),
            )
          : [],
      ),
  });
  onListWalk = createOnListWalk({
    arriveAtRecord: items.arriveAtRecord,
    arriveAtThread: navigation.arriveAtThread,
    arrive: anchorTravel.arrive,
  });

  floatingPanel = createFloatingPanel({
    pageSearchOpen: (get) => targets?.pageSearchOpen(get) ?? false,
    searchPageText: (value) => targets.search(value),
    read,
    threadActions,
    registerChromeThreadPresentation: threadPresenter.registerChromeThreadPresentation,
    onListActions,
    onMe: onListWalk.onMe,
    withdraw: undo.withdraw,
    openThreadSubject: (id, options) =>
      threadDestinations.openThreadSubject(id, options),
    showsOnPage: (get, key) => threadDestinations.showsOnPage(get, key),
    threadOpening: threadDestinations,
    // Resume writing is built once the thread destinations it reveals in stand.
    resumeDraft: (context) => writingResume.resumeDraft(context),
    messageCommands: inlineView,
    commentOnTarget: (...args) => responseSurface.commentOnTarget(...args),
  });
  // The box that writes a page comment is the floating panel's field.
  const pageCommentBox = floatingPanel.pageComment;
  const passageSelection = createPassageSelection({
    restore: anchorTravel.restoreSelection,
  });
  responseSurface = createResponseSurface({
    rememberSelection: passageSelection.remember,
    createPlacement: annotationRenderer?.createFloatingResponsePlacement,
    threadHere: (get) => threadDestinations.threadHere(get),
    threadAtCurrentLocation: (get) => threadDestinations.threadAtCurrentLocation(get),
    threadTarget: (get, id) => threadDestinations.threadTarget(get, id),
    visualActionAnchor,
    designModeActive: designMode.active,
    designTarget: designMode.target,
    openOnDesign: designMode.open,
    isReactArmed: () => reactions.isReactArmed(),
    reactionContextContains: (...args) =>
      Boolean(reactions.reactionContextContains(...args)),
    setReact: (...args) => reactions.setReact(...args),
    openPageThread,
    drawModeActive: () => drawing.drawModeActive(),
    captureActive: () => captureStands(),
    dismissThreadView: () => overlay?.inlineThreadView.dismiss(),
    pageComment: pageCommentBox,
    revealResponseHome: overlaySelected ? null : floatingPanel.revealResponse,
    createComment: (command) => threadActions.create(command)?.delivery ?? null,
    drawingEdits,
  });
  reactions = createReactionController({
    marginEntryChoices: overlay?.marginEntryChoices,
    marginEntryContextContains: overlay?.marginEntryContextContains,
    closeCard: overlay?.closeCard,
    reactionsShown: overlay?.reactionsShown,
    returnToCovered: overlay?.returnToCovered,
    designModeActive: designMode.active,
    response: responseSurface,
    commands: offlineInteractive
      ? null
      : { withdrawReaction: undo.withdraw, postReaction: post },
  });
  targets = createSelectMode({
    commentOnTarget: responseSurface.commentOnTarget,
    updateBox: responseSurface.updateBox,
    readTargets: () => (designMode.active() ? designMode.targets() : aimTargets()),
    armChanged: () => aim.refreshAim(),
    searchPanel: floatingPanel.searchPanel,
  });
  drawing = createDrawingController({
    refreshAim: aim.refreshAim,
    visibleTargets: targets.visibleTargets,
    anchoredDrawing: responseSurface.draftDrawing,
    openAnchoredDrawing: (anchor, drawn) =>
      responseSurface.openAnchoredCommentBox(anchor, "", { drawing: drawn }),
    replaceDrawing,
  });

  writingResume = createWritingResume({
    arriveEditor: anchorTravel.arriveEditor,
  });
  const goToSequence = createGoToSequence({
    heldByMode: floatingPanel.heldByMode,
    openPageMap,
    marginEntries: overlay ?? null,
    commentBox: (get) => responseSurface.commentBadge(get).box,
  });

  const threadActionsLayer = Layer.succeed(ThreadActions, {
    readThreads: readThreadsWithComposing,
    composeThread,
    pressMark,
    registerThreadPresentation: threadPresenter.registerThreadPresentation,
    startThread,
    threadActions,
    commands: inlineView,
  });
  // The chrome's controllers that the Layers below reach, each as the application made
  // it.
  const controllers = Layer.mergeAll(
    Layer.succeed(ResponseSurface, responseSurface),
    Layer.succeed(SelectMode, targets),
    Layer.succeed(OnListWalk, onListWalk),
    Layer.succeed(GoToSequence, goToSequence),
    Layer.succeed(Reactions, reactions),
  );
  const layer = Layer.mergeAll(
    // What the owners hear on every page, the keys they offer among it, in the order the
    // owners are made.
    projectionStamp,
    navigation.layer,
    undo.layer,
    read.layer,
    ...(overlay ? [overlay.layer] : []),
    threadDestinations.layer,
    onListWalk.layer,
    changeWalkLayer,
    passageSelection.layer,
    responseSurface.layer,
    reactions.layer,
    drawing.layer,
    writingResume.layer,
    trafficWatchLayer,
    revealOnShrink,
    dataProjectionLayer,
    ...(offlineInteractive
      ? []
      : [
          touchControlsLayer,
          stampQuestionHere,
          // The page's blanket answers, one row of its controls per outcome.
          items.bulkAnswers,
          walkPublication,
          // What shows where `c` goes.
          showWhereCommentGoes,
        ]),
    // Every page marks its commented words, previews their threads under the pointer
    // and opens one on a press, whoever draws its margin (annotations/comment-marks.js).
    commentMarksLayer({
      rowThread: floatingPanel.hoveredThread,
      threadRow: floatingPanel.threadRow,
      marginThread: overlay ? overlay.marginThread : () => null,
      pageClick: responseSurface.pageClick,
    }).pipe(
      Layer.provide(threadActionsLayer),
      Layer.provideMerge(
        AnchorPlacement.layer({
          pending: (get) =>
            get(anchoredCommentBoxOpen.atom) ? get(pendingAnchor.atom) : null,
          // The paint and aim that stand on the targets placement moves.
          placed: pageGeometry.pageShifted,
        }),
      ),
    ),
    panelControllerLayer(floatingPanel.drawing),
    endGoneReplies,
    stateFeedLayer,
    deliveryLayer,
    appSinceSeenLayer,
    threadActionsLayer,
    openThreadLayer.pipe(Layer.provide(threadActionsLayer)),
    // What the anchored comment box acts by, on whichever surface of the document's root
    // draws it (annotations/composing/anchored-comment-box.js), the floating panel's
    // among them.
    Layer.succeed(CommentBox, { ...responseSurface.box, react: reactions.reactOnBox }),
    pressMapItemLayer({ act: actOn, margin: overlay ?? null }),
    visualActionsLayer(responseSurface.commentOnTarget),
    Layer.effect(
      CommandDispatch,
      Effect.gen(function* () {
        const atoms = yield* AtomRegistry.AtomRegistry;
        const read: AtomRead = (atom) => atoms.get(atom);
        return {
          dispatchWidget: commandDispatch.dispatchWidget,
          recordWidgetAction: commandDispatch.recordWidgetAction,
          takeBackWidgetAction: commandDispatch.takeBackWidgetAction,
          takeBackInRegion: (region) => undo.takeBackInRegion(read, region),
        };
      }),
    ),
    walkOnMeLayer,
    goToLayer,
    pickerLayer,
    searchLayer,
    // Where `c` goes and the control the user sees for a key's route, which the key
    // chips measure (readings/key-badges/command-hints.js).
    Layer.succeed(CommandHintsHost, {
      commentBadge: responseSurface.commentBadge,
      presentedControl: (control) => overlay?.presentedControl(control) ?? control,
    }),
    // The surfaces that give way to page modes, each by its own close
    // (dom/page-modes.js).
    Layer.succeed(PageModeSurfaces, {
      putViewsAway: () => {
        floatingPanel.yieldToMode();
        if (overlay?.inlineThreadView.showing()) overlay.inlineThreadView.dismiss();
      },
      standDownCommentBoxes: responseSurface.standDown,
    }),
    // The page's pointer while Draw mode or Capture area stands, and what a capture reads
    // of the page and lands in.
    pointerClaimLayer({ stroke: drawing.pointer, crosshair: aim.refreshCrosshair }),
    // The reactions standing in the margin and what their view asks of them.
    marginReactionsLayer,
    Layer.succeed(CapturePage, {
      targets: targets.visibleTargets,
      attach: responseSurface.openAnchoredCommentBoxWithMedia,
    }),
    designMode.layer,
    Layer.succeed(PageNavigation, {
      navigateToDatum: anchorTravel.navigateToDatum,
      openWork,
      nextOnMe: (within, caller) => {
        const drawing = drawingOf(caller.scope);
        const region = drawing && elementNamed(readAtom, within, drawing);
        return region
          ? onListWalk.nextWithin({ within: region })
          : Promise.resolve(false);
      },
    }),
    ...(overlay ? [Layer.succeed(MarginLayout, overlay.flushLayout)] : []),
    // What the owners hear beyond that on a live page, which an export, with no panel,
    // comments or server, leaves out.
    ...(offlineInteractive
      ? []
      : [
          version.layer,
          responseSurface.selecting,
          targets.layer,
          aim.layer,
          pageGeometry.layer,
          ...(overlay ? [overlay.following] : []),
          read.watching,
          goToSequence.layer,
          pageMapRow,
          commandReferenceDoors,
        ]),
  ).pipe(Layer.provideMerge(controllers));

  return {
    layer,
    post,
    withdraw: undo.withdraw,
    overlay,
    threadDestinations,
    version,
    designMode,
    anchorTravel,
    floatingPanel,
    responseSurface,
    reactions,
    items,
    writingResume,
  };
}
