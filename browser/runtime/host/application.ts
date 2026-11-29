/* Fixed composition root for browser state, optimistic work, and presentation.

   Importing this module is inert. leaf.js supplies the concrete feature views once and
   mounts the application before widget upgrade; exported functions are stable closures
   for the public widget API and fail clearly if invoked before that boundary. */
import { effect, untracked } from "/vendor/signals-core.js";
import { annotationMode, runtime } from "../state/context.js";
import {
  applicationState,
  setPresentationFailureReporter,
  whenApplicationRegionsPresented,
  whenWidgetsPresented,
  presentDocument,
  applicationPresenter,
  PRESENTATION_DOM,
  readPart,
} from "../state/semantic-state.js";
import { announce } from "../transport/notifications.js";
import { hasObligationSource } from "../state/obligations/source.js";
import { answeredInWords } from "../records/obligations/model.js";
import { readObligations } from "../records/obligations/place.js";
import { watchPendingTraffic } from "../transport/traffic.js";
import { createCommandDispatch } from "../records/pending/dispatch.js";
import { widgetAnswered } from "./widget-state.js";
import { setMounted } from "./mounted.js";
import { holdPlace } from "../readings/user-place.js";
import { motion } from "../dom/motion.js";
import { createDelivery, deliverBookkeeping } from "./delivery.js";
import { keepRefusedWords } from "../records/drafts.js";
import { createProjectionPresentation } from "../records/projection/presentation.js";
import { createUndo } from "../records/undo.js";
import { createDataProjection } from "../records/projection/data.js";
import { createThreadPresentation } from "../records/thread/presentation.js";
import {
  annotationSelection,
  createAnnotationInventory,
} from "../features/annotation-inventory.js";
import { createInlineContributions } from "../features/inline-contributions.js";
import {
  presentingContributions,
  watchContributions,
} from "../features/contributions.js";
import { createThreadDestinations } from "../records/thread/destination.js";
import { createThreadActions } from "../records/thread/actions.js";
import { createQueueActions } from "../state/queue-api.js";
import { createPrimaryReader } from "../records/thread/primary-reader.js";
import { nextRender } from "../lib/frame-pass.js";
import { createReadTracking } from "../records/thread/read.js";
import { createSinceSeen } from "./since-seen.js";
import { createMarginBars } from "../features/margin-bars.js";
import { renderMarginThread } from "../records/thread/inline.js";
import { showHeld, showHeldReadings } from "../records/thread/held-news.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { isThreadEvent } from "../state/pending/model.js";
import {
  placePageThreads as registerPageConsumer,
  renderSurfaces,
  watchThreadSurfaces as watchSurfaces,
} from "../records/thread/surfaces.js";
import { createStateApplication } from "./state-application.js";
import { createStateFeed } from "./state-feed.js";
import { reportCarried, reportPageError } from "../transport/layer-client.js";
import { raiseError } from "../transport/errors.js";
import type { PrimaryRender } from "../records/thread/primary-reader.js";
import type { OpenPrimary } from "../records/thread/destination.js";
import type { PageMapCommands } from "../features/annotation-inventory.js";
import type { ThreadRecord } from "../records/thread/workflow.js";
import type { ViewOutlets } from "../records/thread/thread-card.js";
import type { ThreadPlacements } from "../records/thread/placement.js";
import type { createAnchorTravel } from "../features/anchor-travel.js";
import type { Anchor, ContentVersion } from "../../types/domain.js";
import type { createVersionController } from "../features/version.js";
import type { WireInput } from "../records/composition-input.js";
import type { ReactionCommands } from "../records/thread/reaction-strips.js";
import type { MessageCommands } from "../records/thread/messages.js";
import type { DraftRoute } from "../records/drafts.js";
import type { DeliveryHandle } from "../records/pending/state.js";
import type { scrollThreadIntoView } from "../records/thread/reply-landing.js";
import type { CreateComment } from "../records/thread/actions.js";
import type { landSent } from "../records/thread/landing.js";

type ThreadPresentationOptions = Parameters<typeof createThreadPresentation>[0];
type ThreadDestinations = ReturnType<typeof createThreadDestinations>;
type PresentationSpec = {
  render: PrimaryRender;
  reveal: OpenPrimary;
  answersAtOnce?: boolean;
};
type YieldingSpec = PresentationSpec & {
  yielded: () => (() => void) | null;
  messagesAside?: boolean;
};
type PresentationEntry<T extends PresentationSpec = PresentationSpec> = {
  owner: Element;
  spec: T;
  attached: {
    reader: ReturnType<typeof createPrimaryReader>;
    detach: () => void;
  } | null;
};
/** What host hands the factory of the margin overlay
 * (annotations/annotation-overlay/margin-projection.js, `createMarginProjection`). */
type MarginProjectionOptions = Pick<
  PageMapCommands,
  "leavePageMap" | "openPageMap" | "pageMapDialogContains"
> & {
  inventory: ReturnType<typeof createAnnotationInventory>;
  refreshInventory: ReturnType<typeof createAnnotationInventory>["collect"];
  renderAnnotations: (() => void) & { refresh: () => void };
  openPageThread: ThreadDestinations["openPageThread"];
  returnToPage: ThreadDestinations["returnToPage"];
  designModeActive: () => boolean;
  pointerModeActive: () => boolean;
  scrollThreadIntoView: typeof scrollThreadIntoView;
  renderMarginThread: (
    host: HTMLElement,
    thread: ThreadRecord,
    outlets: ViewOutlets,
  ) => { drawn: ReturnType<typeof renderMarginThread>; stop: () => void };
  placedAt: ThreadPlacements["placedAt"];
  marksFor: (id: string | null) => (Element | Range)[];
  scrollToElement: ReturnType<typeof createAnchorTravel>["scrollToElement"];
  openInPanel: (id: string) => unknown;
};
/** What host calls of the overlay. The boot entry reads the rest of it, which host hands
 * back whole (`mounted.overlay`), so its type is a parameter of the application's. */
type MarginOverlay = {
  paint: (entries: ReturnType<MarginProjectionOptions["refreshInventory"]>) => unknown;
  flushLayout: () => unknown;
  threadPreview: NonNullable<Parameters<typeof createThreadDestinations>[0]["preview"]>;
  entryThread: (node: Element | null) => string | null;
};
type ApplicationDependencies<Overlay extends MarginOverlay = MarginOverlay> = {
  createEngagement: (options: {
    hasPending: () => boolean;
    fabAnchorAt: () => Anchor | null;
    targetPickerOpen: () => boolean;
  }) => {
    unaccountedGesture: () => boolean;
    midComposition: Parameters<typeof createVersionController>[0]["midComposition"];
  };
  activeActionAnchor: ThreadPresentationOptions["activeActionAnchor"];
  targetPickerOpen: () => boolean;
  anchorPlacement: ThreadPresentationOptions["anchorPlacement"] &
    Pick<ThreadPlacements, "savedAt">;
  anchorPaint: ThreadPresentationOptions["anchorPaint"] &
    Pick<MarginProjectionOptions, "marksFor">;
  anchorControls: ThreadPresentationOptions["anchorControls"];
  drawingPaint: ThreadPresentationOptions["drawingPaint"];
  pageGeometry: ThreadPresentationOptions["pageGeometry"];
  readThreadDraft: ThreadPresentationOptions["readDraft"];
  anchorTravel: ReturnType<typeof createAnchorTravel>;
  wireInput: WireInput;
  landInThread: typeof import("../records/thread/landing.js").landInThread;
  landSent: typeof landSent;
  sendReaction: Parameters<typeof createThreadActions>[0]["sendReaction"];
  registerReactSurface: ReactionCommands["registerSurface"];
  compositionSurface: ThreadPresentationOptions["surfaceView"]["composition"];
  arriveAtQueueItem: Parameters<typeof createQueueActions>[0]["arrive"];
  showTodo: MessageCommands["showTodo"];
  nextObligationWithin: (options: {
    within: Element;
    dir?: number;
  }) => Promise<boolean>;
  goToObligation: Parameters<typeof createAnnotationInventory>[0]["goToObligation"];
  state: Pick<
    Parameters<typeof createStateApplication>[0],
    "prepareActivation" | "acceptData" | "notifyDataSubscribers"
  >;
  annotationCommands: PageMapCommands &
    Pick<
      MarginProjectionOptions,
      "designModeActive" | "pointerModeActive" | "scrollThreadIntoView" | "openInPanel"
    > & { resumeDraft: (context: string, route?: DraftRoute) => Promise<void> };
  createMarginProjection?: ((options: MarginProjectionOptions) => Overlay) | undefined;
};

/** The application's routes under Leaf's widget services (host/mounted.js). */
export type ServiceRoutes = Pick<
  ReturnType<typeof createApplication>,
  "openObligation" | "nextObligation" | "openThread" | "startThread" | "postComment"
>;

const commandDispatch = createCommandDispatch();

let application: ReturnType<typeof createApplication> | null = null;
const app = () => {
  if (!application) throw new Error("Leaf application has not been mounted");
  return application;
};

export function mountApplication<Overlay extends MarginOverlay>(
  dependencies: ApplicationDependencies<Overlay>,
) {
  if (application) throw new Error("Leaf application mounted twice");
  const mounted = createApplication(dependencies);
  application = mounted;
  setMounted({
    navigateToDatum,
    holdPlace,
    motion,
    openObligation: mounted.openObligation,
    nextObligation: mounted.nextObligation,
    openThread: mounted.openThread,
    startThread: mounted.startThread,
    postComment: mounted.postComment,
    showHeldReadings,
  });
  return mounted;
}

function createApplication<Overlay extends MarginOverlay>(
  dependencies: ApplicationDependencies<Overlay>,
) {
  // A renderer's rejection reaches the coordinator after a paint may have reported it.
  setPresentationFailureReporter(reportCarried);
  const { ledger } = commandDispatch;
  watchPendingTraffic(applicationState.select((root) => root.effective.sending));
  const hasPending = () => ledger.snapshot().length > 0;
  const engagement = dependencies.createEngagement({
    hasPending,
    fabAnchorAt: dependencies.activeActionAnchor,
    targetPickerOpen: dependencies.targetPickerOpen,
  });
  let threadPresenter: ReturnType<typeof createThreadPresentation>;
  let stateApplication: ReturnType<typeof createStateApplication> | undefined;
  let queuedInvalidation = false;

  const stateApplying = () => stateApplication?.isApplying() ?? false;

  // The destinations are built after the overlay, whose thread preview they take, and
  // the views built below before them hold this forwarder to open a thread.
  const openPageThread: ThreadDestinations["openPageThread"] = (...args) =>
    threadDestinations.openPageThread(...args);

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

  let delivery: ReturnType<typeof createDelivery>;
  const presentThread = () => threadPresenter.present();
  // A mechanical repaint — a draft, a hover, a narrowing — owes only the threads.
  // The presentation coordinator has already reported any paint that failed, once, for
  // the region that owns it; this observes the rejection rather than accounting for the
  // same fault a second time.
  const refreshThread = () => presentThread().catch(() => undefined);

  function afterEnqueue(entry: DeliveryHandle) {
    // Enqueue has already published and claimed its presentation, whose coordinator
    // reports any failed paint. The entry's answer describes the server's durable
    // decision, so a local announcement failure is reported here rather
    // than turning an accepted gesture into an apparent refusal, and it cannot strand
    // the gesture before transport or leave later sends behind an unanswered entry.
    try {
      // A reaction announces its own emoji and place as it is sent (reactions.js).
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
    onCollision: (attempt) =>
      raiseError(`Couldn't send — attempt ${attempt} is already in use`),
    answered: widgetAnswered,
  });

  const { post } = commandDispatch;

  const undo = createUndo({
    post,
    stateApplying,
    unaccountedGesture: engagement.unaccountedGesture,
    openThread: openPageThread,
    threadPlace: (id) => dependencies.anchorTravel.threadDestination(id),
    arrive: dependencies.anchorTravel.arrive,
    resumeDraft: (context, route) =>
      dependencies.annotationCommands.resumeDraft(context, route),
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
    sendReaction: dependencies.sendReaction,
    currentRevision: () => runtime.currentRevision,
    open: openPageThread,
  });
  // A widget's `StartThread`: posts the comment, then lands the user on the thread it
  // starts as a send from Leaf's own comment box does
  // (annotations/composing/selection.js): once the thread presentation draws it, with
  // the page left where it stands, and only while the user hasn't moved on.
  const startThread = (command: CreateComment) => {
    const intent = retainUserIntent();
    const started = threadActions.create(command);
    if (started)
      void refreshThread().then(() =>
        threadActions.open(started.key, { part: "thread", travel: false, intent }),
      );
    return started;
  };
  const queueActions = createQueueActions({
    arrive: (item) => dependencies.arriveAtQueueItem(item),
  });
  const replyView = {
    actions: threadActions,
    wireInput: dependencies.wireInput,
    landSent: dependencies.landSent,
    landInThread: dependencies.landInThread,
  };
  const settlementView = {
    pendingEntries: ledger.snapshot,
    actions: threadActions,
    undo,
  };
  const reactionView = {
    registerSurface: dependencies.registerReactSurface,
    actions: threadActions,
  };
  const inlineView = {
    reply: replyView,
    settlement: settlementView,
    reaction: reactionView,
    // Where the words a thread is about stand, which a thread quoting them reads.
    placedAt: dependencies.anchorPlacement.placedAt,
    read,
    openThread: openPageThread,
    landInThread: dependencies.landInThread,
    // Where a promise's word in a message's head leads: its to-do's row in On <agent>.
    showTodo: dependencies.showTodo,
  };
  const surfaceView = {
    ...inlineView,
    composition: dependencies.compositionSurface,
  };

  const annotations = createAnnotationInventory({
    readObligations,
    placedAt: dependencies.anchorPlacement.placedAt,
    savedAt: dependencies.anchorPlacement.savedAt,
    openThread: openPageThread,
    goToObligation: dependencies.goToObligation,
    resumeDraft: dependencies.annotationCommands.resumeDraft,
    scrollToElement: dependencies.anchorTravel.scrollToElement,
  });
  const inlineContributions = createInlineContributions(annotations);
  createMarginBars(annotations);
  // Print hides contributed controls and cannot supply their visibility reading.
  // Refuse the annotation pass whole until the document returns to screen media.
  const onPaper = matchMedia("print");
  function refreshAnnotationInventory() {
    if (onPaper.matches) return annotations.read();
    presentingContributions();
    inlineContributions.present();
    const entries = annotations.collect();
    dependencies.annotationCommands.renderPageMapDialog(entries);
    return entries;
  }
  // The margin's annotations, which the margin's own geometry and contributions also
  // redraw directly, at once, since a contribution's control and the focus prepared on
  // it must stand when the call returns (features/contributions.js). `refresh()` redraws them
  // once they have been drawn.
  let annotationsDrawn = false;
  const paintAnnotations = () => {
    annotationsDrawn = true;
    if (!onPaper.matches) {
      const entries = refreshAnnotationInventory();
      overlay?.paint(entries);
    }
  };
  // A direct draw can show what the presenter's last paint did not read, such as the
  // age of a message in a card a gesture just opened, so it follows its own reads until
  // the presenter's next paint reads them all again, or until its caller stops it, and
  // a change to one, such as the clock, repaints through the presenter.
  const following: Set<() => void> = new Set();
  const forget = () => {
    for (const stop of following) stop();
  };
  const follow = <T>(draw: () => T): { drawn: T; stop: () => void } => {
    let first = true;
    let drawn: T | undefined;
    const stopEffect = effect(() => {
      if (first) {
        first = false;
        drawn = draw();
      } else untracked(() => void marginPresentation?.present());
    });
    // The draw may itself have drawn something directly, which follows its own reads
    // beside this one; a follow stopped leaves the set, so nothing it drew stays held.
    const stop = () => {
      following.delete(stop);
      stopEffect();
    };
    following.add(stop);
    return { drawn: drawn as T, stop };
  };
  const renderAnnotations = () => {
    forget();
    follow(paintAnnotations);
  };
  renderAnnotations.refresh = () => {
    if (annotationsDrawn) renderAnnotations();
  };
  // The inventory lists the marks the projection's chrome paints, reading their nodes,
  // which signals cannot track, so it reads the parts that move them itself, and
  // reads them once that region has committed. What the thread pass decides about
  // each thread, where it is placed and whether a widget seats it, and the
  // ages the margin shows are followed with the rest of what this paint reads, so a
  // commit that moves one and the clock repaint them by the same proof.
  const annotationInputs = readPart(annotationSelection);
  let marginPresentation: ReturnType<typeof applicationPresenter> | null = null;
  const mountAnnotations = () => {
    const presentation = applicationPresenter({
      region: "annotations",
      after: PRESENTATION_DOM.obligations,
      reading: () => annotationInputs(),
      paint: () => {
        forget();
        paintAnnotations();
      },
    });
    marginPresentation = presentation;
    void presentation.present();
    // A paint on paper read no ages, so the return to screen paints through the
    // presenter, which follows them again.
    onPaper.addEventListener("change", () => {
      if (!onPaper.matches) void presentation.present();
    });
    watchContributions(({ immediate }) => {
      renderAnnotations();
      if (immediate) overlay?.flushLayout();
    });
  };
  const overlay = dependencies.createMarginProjection?.({
    inventory: annotations,
    refreshInventory: refreshAnnotationInventory,
    renderAnnotations,
    openPageThread,
    returnToPage: () => threadDestinations.returnToPage(),
    designModeActive: dependencies.annotationCommands.designModeActive,
    pointerModeActive: dependencies.annotationCommands.pointerModeActive,
    leavePageMap: dependencies.annotationCommands.leavePageMap,
    openPageMap: dependencies.annotationCommands.openPageMap,
    pageMapDialogContains: dependencies.annotationCommands.pageMapDialogContains,
    scrollThreadIntoView: dependencies.annotationCommands.scrollThreadIntoView,
    // A card a gesture opens draws its thread outside the presenter's paint, and
    // follows what it read, its messages' ages among them, until the card draws again
    // or closes (thread-preview.js, `stopDraw`).
    renderMarginThread: (host, thread, outlets) =>
      follow(() => renderMarginThread(host, thread, inlineView, outlets)),
    placedAt: dependencies.anchorPlacement.placedAt,
    marksFor: (id) => dependencies.anchorPaint.marksFor(id),
    scrollToElement: dependencies.anchorTravel.scrollToElement,
    openInPanel: dependencies.annotationCommands.openInPanel,
  });
  const threadDestinations = createThreadDestinations({
    threadIdsAt: annotations.threadIdsAt,
    placedAt: dependencies.anchorPlacement.placedAt,
    scrollToThread: dependencies.anchorTravel.scrollToThread,
    revealThread: dependencies.anchorTravel.revealThread,
    arrive: dependencies.anchorTravel.arrive,
    prepareNavigationStep: dependencies.anchorTravel.prepareNavigationStep,
    ...(overlay ? { preview: overlay.threadPreview } : {}),
  });

  threadPresenter = createThreadPresentation({
    surfaceView,
    anchorPlacement: dependencies.anchorPlacement,
    anchorPaint: dependencies.anchorPaint,
    anchorControls: dependencies.anchorControls,
    drawingPaint: dependencies.drawingPaint,
    pageGeometry: dependencies.pageGeometry,
    readDraft: dependencies.readThreadDraft,
    activeActionAnchor: dependencies.activeActionAnchor,
    renderSurfaces,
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
    travellingTo: dependencies.anchorTravel.travellingTo,
    // The margin's own commit, which reply continuity waits for; before the margin
    // mounts there is nothing to wait for.
    marginCommitted: () => marginPresentation?.committed() ?? Promise.resolve(),
    read,
  });
  const accountPending = (events: Parameters<typeof ledger.present>[0]) => {
    ledger.present(events);
    releasePendingSafely("receipt presentation");
  };

  const installedState = createStateApplication({
    prepareActivation: dependencies.state.prepareActivation,
    acceptData: dependencies.state.acceptData,
    notifyDataSubscribers: dependencies.state.notifyDataSubscribers,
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
    refusedWords: keepRefusedWords,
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

  const feed = createStateFeed({
    prepareActivation: dependencies.state.prepareActivation,
    stateInHand: installedState.stateInHand,
    stateApplying,
    invalidateDom,
    receiveState,
  });

  const threadSurfaceCommands = {
    invalidate: invalidateDom,
    composition: dependencies.compositionSurface,
    reveal: openPageThread,
  };
  // data-annotations=page is the one switch that hands presentation to the page: the
  // page's thread outlets refuse a document that keeps Leaf's own margin.
  const requirePageAnnotations = () => {
    if (annotationMode !== "page")
      throw new Error("Page annotation presentation requires data-annotations=page");
  };
  // The widgets whose element has `threadOutlets` (records/thread/surfaces.js), registered
  // for as long as they stand.
  const watchThreadSurfaces = () => watchSurfaces(threadSurfaceCommands);
  const placePageThreads: (
    ...args: [
      Parameters<typeof registerPageConsumer>[0],
      Parameters<typeof registerPageConsumer>[1],
    ]
  ) => ReturnType<typeof registerPageConsumer> = (owner, render) => {
    requirePageAnnotations();
    return registerPageConsumer(owner, render, threadSurfaceCommands);
  };

  // One reader is the page's primary at a time (records/thread/destination.js). Leaf's own
  // chrome registers one that yields (`registerChromeThreadPresentation`, which the
  // runtime alone is handed): a reader the page's package registers
  // takes the place while it stands, since the author's presentation outranks Leaf's
  // defaults, and the chrome's returns when it leaves. `primary` says which holds it. The
  // chrome's `yielded`, asked before its reader goes, returns how to hand the reader
  // taking its place the conversation it shows, which runs once the package holds its
  // registration, as that reader may ask it to present.
  // A presentation that makes room for the agent's answer to the user's last turn
  // itself says so (`answersAtOnce`), and its reader draws that answer at once.
  const attachPresentation = (
    owner: Element,
    {
      render,
      reveal,
      answersAtOnce = false,
      messagesAside = false,
    }: PresentationSpec & { messagesAside?: boolean },
    onFailure: (() => void) | undefined = undefined,
  ) => {
    const reader = createPrimaryReader(
      owner,
      render,
      inlineView,
      () => threadPresenter.present(),
      { answersAtOnce, messagesAside, ...(onFailure ? { onFailure } : {}) },
    );
    const detachDestination = threadDestinations.register(owner, reveal, reader);
    let detachPresentation;
    try {
      detachPresentation = threadPresenter.registerPrimary(reader);
    } catch (error) {
      detachDestination();
      reader.unregister();
      throw error;
    }
    return {
      reader,
      detach() {
        detachDestination();
        detachPresentation();
      },
    };
  };
  let yielding: (Omit<PresentationEntry, "spec"> & { spec: YieldingSpec }) | null =
    null;
  let authored: PresentationEntry | null = null;
  const restoreYielding = () => {
    if (yielding && !yielding.attached)
      yielding.attached = attachPresentation(yielding.owner, yielding.spec);
  };
  // A package's reader takes the place from the chrome's.
  const takePlace = (entry: PresentationEntry) => {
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
  // A package's reader whose pass failed holds nothing: its threads, and the asks in
  // them, would stand in no surface the user can reach, and opening one would ask the
  // failed reader again. So it gives the place back to the chrome's, whose floating
  // panel draws them, until the package asks to draw again (`update`), when it takes
  // the place, and the thread open in the panel, back. It gives way on the next frame,
  // once the failed pass has rejected the `update` that asked for it, unless a later
  // pass of its own has painted by then.
  const fallBack = (entry: PresentationEntry) => {
    if (authored !== entry || !entry.attached?.reader.failed) return;
    entry.attached.detach();
    entry.attached = null;
    restoreYielding();
  };
  const presentThreads = <T extends PresentationSpec>(
    owner: Element,
    spec: T,
    install: (entry: PresentationEntry<T>) => void,
  ) => {
    const entry: PresentationEntry<T> = { owner, spec, attached: null };
    install(entry);
    let active = true;
    return Object.freeze({
      get primary() {
        return Boolean(entry.attached);
      },
      update: ({ release = false } = {}) => {
        if (active && authored === entry && !entry.attached) takePlace(entry);
        if (release) entry.attached?.reader.release();
        return threadPresenter.present();
      },
      unregister() {
        if (!active) return;
        active = false;
        entry.attached?.detach();
        entry.attached = null;
        const yieldingEntry: PresentationEntry | null = yielding;
        if (yieldingEntry === entry) yielding = null;
        if (authored === entry) {
          authored = null;
          restoreYielding();
        }
      },
    });
  };

  const mounted = {
    withdraw: undo.withdraw,
    midComposition: engagement.midComposition,
    hasPending,
    invalidateDom,
    annotations,
    renderAnnotations,
    mountAnnotations,
    overlay,
    threadDestinations,
    read,
    mountRead: read.mount,
    registerThreadPresentation: (owner: Element, spec: PresentationSpec) =>
      presentThreads(owner, spec, takePlace),
    registerChromeThreadPresentation: (owner: Element, spec: YieldingSpec) =>
      presentThreads(owner, spec, (entry) => {
        if (yielding)
          throw new Error("The page already has a yielding Thread presentation");
        yielding = entry;
        if (!authored) entry.attached = attachPresentation(owner, spec);
      }),
    navigateToDatum: dependencies.anchorTravel.navigateToDatum,
    post,
    readAndApply: feed.readAndApply,
    refreshThread,
    presentThread,
    watchThreadSurfaces,
    placePageThreads,
    threadActions,
    // A widget's `OpenThread`, and the render gate's opening of a thread with the
    // route's options (destination.js, `openPageThread`).
    openThread: threadActions.open,
    startThread,
    // The comment post under `startThread`, which opens nothing, for the suite's
    // publications that must leave the view where it stands.
    postComment: threadActions.create,
    // The panel's On rows' own arrival, where `m` would arrive (state/queue-api.js).
    queueActions,
    // Goes to an obligation by its id, which is also its row's on an On list: an
    // update's or a to-do's at its row's arrival, a question asked in words at its
    // message, and any other where the walk would.
    openObligation(id: string) {
      const item = readObligations().byId.get(id);
      if (!item) return Promise.resolve(false);
      if (hasObligationSource(item, "update") || hasObligationSource(item, "todo"))
        return queueActions.open(id);
      if (item.thread !== null && answeredInWords(item)) {
        showHeld(item.thread);
        return threadDestinations.openPageThread(item.message, {
          part: "message",
        });
      }
      return dependencies.goToObligation(item);
    },
    // The On Me walk within one region (panel/queue-walk.js), the walk an `lf-tally` steps.
    nextObligation: (
      options: Parameters<ApplicationDependencies["nextObligationWithin"]>[0],
    ) => dependencies.nextObligationWithin(options),
    startFeed: feed.startFeed,
    wireInput: dependencies.wireInput,
  };
  return mounted;
}

export const dispatchWidget: ReturnType<
  typeof createCommandDispatch
>["dispatchWidget"] = commandDispatch.dispatchWidget;
// A widget can draw before the application mounts, as one a page's own script defines
// does. No document-wide presenter exists yet then, and each presents the document as
// it stands when the mount registers it, so the request has nothing to reach.
export const invalidateDom: ReturnType<
  typeof createApplication
>["invalidateDom"] = () =>
  application ? application.invalidateDom() : Promise.resolve();
export const navigateToDatum: ReturnType<
  typeof createApplication
>["navigateToDatum"] = (...args) => app().navigateToDatum(...args);
export const post = commandDispatch.post;
export const placePageThreads: ReturnType<
  typeof createApplication
>["placePageThreads"] = (...args) => app().placePageThreads(...args);
export const registerThreadPresentation: ReturnType<
  typeof createApplication
>["registerThreadPresentation"] = (...args) =>
  app().registerThreadPresentation(...args);
export const threadActions = Object.freeze({
  reply: (
    ...args: Parameters<ReturnType<typeof createApplication>["threadActions"]["reply"]>
  ) => app().threadActions.reply(...args),
  resolve: (
    ...args: Parameters<
      ReturnType<typeof createApplication>["threadActions"]["resolve"]
    >
  ) => app().threadActions.resolve(...args),
  reopen: (
    ...args: Parameters<ReturnType<typeof createApplication>["threadActions"]["reopen"]>
  ) => app().threadActions.reopen(...args),
  setReaction: (
    ...args: Parameters<
      ReturnType<typeof createApplication>["threadActions"]["setReaction"]
    >
  ) => app().threadActions.setReaction(...args),
});
export const wireInput: WireInput = (...args) => app().wireInput(...args);
