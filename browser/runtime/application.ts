/* The composition root: the Layer that makes the page's owners from one another, and the
   views that draw them.

   Importing this module is inert. leaf.js hands `applicationLayer` the initial document
   and the annotation overlay it loaded, if any, and mounts the document's root with the
   Layer, which holds what each owner hears, such as the document's events and the keys
   it offers, in the root's scope. The page then starts over what the root drew
   (page-startup.js). Other modules reach an owner by its service: host/app-services.js's,
   the page's thread acts (records/thread/actions.js, `ThreadActions`), the margin
   (annotations/overlay.js, `Margin`), and what boot and startup ask (page-startup.js,
   `Application`).

   Each owner is made after what it uses. Anchor travel, version travel and the page's
   state are services the rest are made from. The comment box, its modes and page geometry
   are modules that import what they read, and take part only through their Layers. Work
   an owner does on what a view draws binds where the view mounts, as the floating panel
   binds to its box (panel/panel.js, `PanelHost`). The readers and the surfaces over the
   page supply themselves to the thread opening and to travel as they stand
   (records/thread/destination.js; features/anchor-travel.js).

   TODO(2026-12-06): Consolidate chrome custom elements (`LeafText`) into the document's
   root, and retire `AtomRead`, `dom/focus.ts` and `dom/keyboard/`. */
import { Effect, Layer, Scheduler } from "/vendor/effect-ui.js";
import { readAtom, type AtomRead } from "./base/state-atom.js";
import { shutUnanswered, shutUnsent } from "./lib/copied-controls.js";
import { nextRender } from "./lib/frame-pass.js";
import { offlineInteractive, runtimeAtoms } from "./state/context.js";
import { applicationState } from "./state/semantic-state.js";
import { Notifications } from "./transport/notifications.js";
import { isTask, questionScope } from "./state/work/source.js";
import { answeredInWords } from "./records/questions/model.js";
import { readWork } from "./records/work/place.js";
import {
  createQuestionArrival,
  createQuestionView,
  stampQuestionHere,
} from "./records/questions/view.js";
import { Traffic } from "./transport/traffic.js";
import {
  createCommandDispatch,
  createCommandLedger,
  createSender,
} from "./records/pending/dispatch.js";
import { CommandDispatch, PageNavigation } from "./host/app-services.js";
import { syncScheduler } from "./base/effect-runtime.js";
import { Delivery } from "./host/delivery.js";
import { StateApplication } from "./host/state-application.js";
import { StateFeed } from "./host/state-feed.js";
import { sinceSeenLayer } from "./host/since-seen.js";
import { sayLeftDraft } from "./panel/left-drafts.js";
import { refuseData, seatLayer } from "./host/widget-seat.js";
import { createWritingResume } from "./records/draft-resume.js";
import { projectionStamp } from "./records/projection/presentation.js";
import { createUndo } from "./records/undo.js";
import { walkPublication } from "./records/walk-position.js";
import { Walks } from "./records/walks.js";
import { createDataProjection } from "./records/projection/data.js";
import { AnchorPlacement, placeAgain } from "./records/thread/anchor-placement.js";
import { openThreadLayer } from "./host/leaf-services.js";
import { datumOf } from "./records/thread/outlets.js";
import { createThreadPresentation } from "./records/thread/presentation.js";
import { keepRepliedThreads } from "./records/thread/replies.js";
import {
  attachPrimary,
  createThreadDestinations,
  drawn,
  record,
  release,
  supplyCard,
} from "./records/thread/destination.js";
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
import { ThreadsHere, threadKeysLayer } from "./records/thread/thread-keys.js";
import {
  nodeInRegion,
  pendingPlacement,
  placedThread,
  readThreads as readPlacementThreads,
  threadsInSection,
  type ThreadRegion,
} from "./records/thread/placement.js";
import { createWorkListActions } from "./state/work-list-api.js";
import { isThreadEvent } from "./state/pending/model.js";
import {
  annotationInventory,
  createItemActs,
} from "./features/annotation-inventory.js";
import { contributionEntries } from "./features/contributions.js";
import {
  AnchorTravel,
  anchorTravelLayer,
  focusForNavigation,
  supplyClearance,
  supplyFocus,
} from "./features/anchor-travel.js";
import { RevisionHost, Versions, type InitialDocument } from "./features/version.js";
import { holdFailedSave } from "./features/version-picker.js";
import { midComposition } from "./annotations/composing/engagement.js";
import {
  boxAnchor,
  boxDraftOnPage,
  CommentBox,
  commentSeatAtom,
} from "./annotations/composing/box.js";
import { BoxAct } from "./annotations/composing/box-view.js";
import { restoreSelectionLayer } from "./annotations/composing/capture.js";
import {
  commentBox,
  commentLayer,
  PageField,
  showWhereCommentGoes,
} from "./annotations/composing/comment-destination.js";
import { selectionLayer } from "./annotations/composing/page-selection.js";
import { Draw } from "./annotations/composing/drawing.js";
import { designModeLayer } from "./annotations/design.js";
import { pointerClaimLayer } from "./annotations/composing/pointer-claim.js";
import { Aim } from "./annotations/composing/aim.js";
import {
  PageFinder,
  pickerLayer,
  searchMarksLayer,
} from "./annotations/composing/page-search.js";
import { SelectMode } from "./annotations/composing/select-mode.js";
import {
  marginReactionsLayer,
  putAwayReactions,
  reactionsLayer,
} from "./annotations/reactions.js";
import { visualActionsLayer } from "./annotations/visual-actions.js";
import { commentMarksLayer } from "./annotations/comment-marks.js";
import { revealOnShrink } from "./readings/off-flow.js";
import {
  pageGeometryLayer,
  pageShifted,
  refreshLayout,
} from "./annotations/page-geometry.js";
import { type MarginChrome, noMarginChrome } from "./annotations/margin-chrome.js";
import { Margin } from "./annotations/overlay.js";
import { hiddenIconLayer } from "./readings/authored-tree.js";
import type { IconFeature } from "./readings/seat.js";
import { createPanel } from "./panel/panel.js";
import { PanelActs, viewChannel } from "./panel/panel-events.js";
import { panelShows } from "./panel/panel-state.js";
import { PageMapDoor, pageMapRow, pressMapItemLayer } from "./panel/page-map-dialog.js";
import { walkKeysLayer } from "./panel/page-walk-keys.js";
import { createQuestionWalk } from "./panel/question-walk.js";
import { sampleStepsLayer } from "./panel/reading-steps.js";
import { createThreadWalk } from "./panel/thread-walk.js";
import { GoToSequence } from "./panel/page-keys/go-to-sequence.js";
import { commandReferenceDoors } from "./panel/page-keys/command-reference.js";
import { touchControlsLayer } from "./panel/page-keys/touch-controls.js";
import { elementNamed } from "./readings/anchor-resolution.js";
import { drawingOf, drawnWidget } from "./readings/references.js";
import { elementById } from "./readings/passages.js";
import { declareContainerScope } from "./dom/keyboard/key-location.js";
import { declareReading } from "./dom/focus-layers.js";
import { landingPlace } from "./readings/reading-place.js";
import { PageModes } from "./dom/page-modes.js";
import { registered } from "./lib/effect-helpers.js";
import { retainUserIntent } from "./dom/user-intent.js";
import { readPageSourceIndex } from "./state/widget-output.js";
import { sourceParentsOf, type SourceElement } from "./state/page-source.js";
import { ServerClient } from "./transport/server-client.js";
import { Application } from "./page-startup.js";
import type { ContentVersion } from "../types/domain.js";
// Leaf's text field, the editor every comment box draws (records/comment-field.js).
import "./annotations/composing/text-field.js";
import type { CreateComment } from "./records/thread/actions.js";
import type * as AnnotationOverlay from "./annotations/annotation-overlay/index.js";

type ApplicationOptions = {
  initialDocument: InitialDocument;
  annotationRenderer: typeof AnnotationOverlay | null;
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
// The open comment box a widget's reading names (`composing`), read through `get`: the
// box's state and where placement puts it.
const readActiveComposition = (
  get: AtomRead,
  region?: ThreadRegion,
): ActiveComposition | null => {
  const anchor = boxDraftOnPage(get)?.anchor;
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
    get datums() {
      const datums = new Map<string, string>();
      for (const { id, anchor } of regionId ? threadsInSection(get, regionId) : []) {
        const placement = placedThread(get, id);
        const datum = anchor && datumOf(anchor, placement);
        if (datum && placement?.status !== "outdated") datums.set(id, datum);
      }
      return datums;
    },
    get composing() {
      return readActiveComposition(get, region);
    },
    get commentable() {
      return !offlineInteractive && readPageSourceIndex(get).has(regionId);
    },
  }) satisfies RegionThreadsReading;
}

const trafficWatchLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const traffic = yield* Traffic;
    const stop = traffic.watchPending(
      applicationState.select((root) => root.effective.sending),
    );
    yield* Effect.addFinalizer(() => Effect.sync(stop));
  }),
);
// The gestures this tab has sent that the log hasn't answered, read through `get`.
const pendingEntries = (get: AtomRead) => get(runtimeAtoms.unresolved);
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

/** The page's owners and the views that draw them, as Layers of the document's root. */
export function applicationLayer({
  initialDocument,
  annotationRenderer,
}: ApplicationOptions) {
  const ledger = createCommandLedger();
  const threadDestinations = createThreadDestinations({
    threadIdsAt: annotationInventory.threadIdsAt,
  });
  // The controls that act for a widget where a surface shows them now: each action
  // its contributions offer, as the margin's Accept and Reject for a suggestion.
  const sourceControls = (source: Element) =>
    [...contributionEntries()].flatMap((offered) =>
      offered.source() === source
        ? offered.reading.entries.flatMap((entry) =>
            entry.behavior === "status"
              ? []
              : (offered.registration.control(entry.key, null, true) ?? []),
          )
        : [],
    );
  const questionArrival = createQuestionArrival({ focusForNavigation, sourceControls });

  const versionsLayer = Versions.layer(initialDocument).pipe(
    Layer.provide(
      Layer.succeed(RevisionHost, {
        midComposition,
        refreshLayout,
        captureQuestionCurrentLocation: questionArrival.captureCurrentLocation,
        restoreQuestionCurrentLocation: questionArrival.restoreCurrentLocation,
      }),
    ),
  );
  const deliveryLayer = Layer.unwrap(
    Effect.gen(function* () {
      const { receiveState, runSerialized } = yield* StateApplication;
      const { reportCarried } = yield* ServerClient;
      return Delivery.layer({
        ledger,
        applyAcceptedState: receiveState,
        settleRejected: async (entry, state, cover) => {
          if (state)
            await receiveState(state).catch((error) =>
              reportCarried(error, "state in refused event response"),
            );
          return runSerialized(async () => {
            const dependents = ledger.refuse(entry, cover);
            drawnAnswers([
              entry.event.attempt,
              ...dependents.map(({ attempt }) => attempt),
            ]);
            return dependents;
          });
        },
      });
    }),
  );
  const stateLayer = Layer.mergeAll(StateFeed.layer({}), deliveryLayer).pipe(
    Layer.provideMerge(
      StateApplication.layer({
        accountPending: (events) => drawnAnswers(ledger.present(events)),
      }),
    ),
    Layer.provideMerge(versionsLayer),
  );

  const owners = Layer.unwrap(
    Effect.gen(function* () {
      const travel = yield* AnchorTravel;
      const delivery = yield* Delivery;
      const { receiveState } = yield* StateApplication;
      const notifications = yield* Notifications;
      const pageMap = yield* PageMapDoor;
      const comment = yield* CommentBox;
      const serverClient = yield* ServerClient;
      const modes = yield* PageModes;
      const { arrive, moveThread, openPageThread, showElement } = travel;

      // Where a landing in the document goes, which is version continuity's reading of
      // what is on screen.
      declareReading(landingPlace);
      declareContainerScope((get, container) => {
        const held = readWork(get, container).all;
        return held.length === 1 ? questionScope(held[0]!.id) : null;
      });
      if (offlineInteractive) {
        applicationState.setHostAvailable(false);
        window.addEventListener("submit", shutUnsent);
        for (const aim of ["pointerover", "focusin"])
          window.addEventListener(aim, shutUnanswered);
      }

      const writingResume = createWritingResume({
        modes,
        arriveEditor: travel.arriveEditor,
      });
      const threadWalk = createThreadWalk({
        openPageThread,
        threadAtCurrentLocation: threadDestinations.threadAtCurrentLocation,
        showDraft: writingResume.showDraft,
      });
      const questions = createQuestionView({
        arrivalFocus: questionArrival.arrivalFocus,
        arrive,
        openPageThread,
        sourceControls,
      });
      const questionWalk = yield* createQuestionWalk({
        notifications,
        arriveAtRecord: questions.arriveAtRecord,
        openPageThread,
        arrive,
      });
      const workListActions = createWorkListActions({
        arrive: questionWalk.arriveAtItem,
      });
      // A press on an item of the inventory, in the margin or the Page Map, runs the act
      // it carries through the owners that do it.
      const actOn = createItemActs({
        modes,
        openThread: openPageThread,
        goToQuestion: questionWalk.goToQuestion,
        resumeDraft: writingResume.resumeDraft,
      });
      const overlay = annotationRenderer?.createMarginProjection({
        inventory: annotationInventory,
        act: actOn,
        openPageThread,
        openPageMap: pageMap.open,
        pageMapDialogContains: pageMap.contains,
        openInPanel: (id) => moveThread(id, "panel"),
        drawn,
        opening: { record, release, supplyCard },
        supplyFocus,
      });
      const margin = overlay?.margin ?? (yield* Margin);

      const { send, post } = createSender({
        ledger,
        afterEnqueue: (entry) => {
          // Enqueue has already published, and each owner that draws what it published
          // reports a failed draw of its own. The entry's answer describes the server's
          // durable decision, so a local announcement failure is reported here rather
          // than turning an accepted gesture into an apparent refusal, and it cannot strand
          // the gesture before transport or leave later sends behind an unanswered entry.
          try {
            // A reaction announces its own emoji and place as it is sent
            // (records/thread/actions.js).
            if (isThreadEvent(entry.event) && !entry.event.emoji)
              notifications.announce("Message added");
            if (entry.event.kind === "edit") notifications.announce("Message edited");
          } catch (error) {
            serverClient.reportPageError(error, "optimistic presentation");
          } finally {
            delivery.drain(entry);
          }
        },
      });
      const undo = createUndo({
        post,
        openThread: openPageThread,
        showElement,
        resumeDraft: writingResume.resumeDraft,
      });
      const commandDispatch = createCommandDispatch({
        send,
        // A widget's gesture is announced by the name the widget gave it, the name its
        // undo is announced by too. The live region alone says it: the pick is drawn
        // where the user made it.
        sent: (entry, wrote) => {
          if (wrote) undo.retainGesture(entry.event.attempt, { wrote });
          const says = entry.event.kind === "action" && entry.event.says;
          if (!says) return;
          void entry.answer.then((admitted) => {
            if (admitted) notifications.announce(says);
          });
        },
        withdraw: undo.withdraw,
      });

      const read = createReadTracking({
        modes,
        // The one bookkeeping door (delivery.js): the page draws the versions read as it
        // sends them, and they stand read or unread again by whatever the answer says.
        markRead: async (messages: ContentVersion[]) => {
          applicationState.markRead(messages);
          try {
            return await delivery.deliverBookkeeping(
              { kind: "read", messages },
              receiveState,
            );
          } finally {
            applicationState.settleMarkRead(messages);
          }
        },
        openThread: openPageThread,
      });
      const threadActions = createThreadActions({
        post,
        withdraw: undo.withdraw,
        open: openPageThread,
      });
      const messageCommands = {
        reply: { actions: threadActions, landSent, landInThread },
        resolution: { pendingEntries, actions: threadActions, undo },
        reaction: { actions: threadActions },
        read,
        openThread: openPageThread,
      };
      const threadPresenter = createThreadPresentation({
        composition: {
          open: comment.commentOn,
          // The outlet the open box stands in, by the id its element wears.
          outlet: (get: AtomRead) => get(commentSeatAtom)?.outlet ?? null,
        },
        attachPrimary,
      });
      const floatingPanel = createPanel({
        comment,
        modes,
        read,
        threadActions,
        registerChromeThreadPresentation:
          threadPresenter.registerChromeThreadPresentation,
        workListActions,
        withdraw: undo.withdraw,
        threadOpening: threadDestinations,
        showElement,
        moveThread,
        supplyClearance,
        resumeDraft: writingResume.resumeDraft,
        messageCommands,
      });

      // Where the user is among the threads, as the comment box's `c` and a drawn
      // thread's keys read it (records/thread/thread-keys.js, `ThreadsHere`): the
      // opening's readings of the thread the user is at.
      const threadsHere = {
        threadHere: threadDestinations.threadHere,
        threadAtCurrentLocation: threadDestinations.threadAtCurrentLocation,
      };

      // The owners the Layers below reach.
      const services = Layer.mergeAll(
        Layer.succeed(Application, {
          floatingPanel,
          questionArrival,
          writingResume,
          threadDestinations,
        }),
        Layer.succeed(Margin, margin),
        Layer.succeed(ThreadActions, {
          readThreads: readThreadsWithComposing,
          composeThread: (caller, datum) =>
            composeThreadAt(caller, datum, comment.commentOn),
          pressMark: margin.pressMark,
          registerThreadPresentation: threadPresenter.registerThreadPresentation,
          // A widget's `ThreadAction` (`kind: "start"`): posts the comment, then lands the
          // user on the thread it starts as a send from Leaf's own comment box does
          // (annotations/composing/box.js), with the page left where it stands, and
          // only while the user hasn't moved on.
          startThread: (command: CreateComment) => {
            const intent = retainUserIntent();
            const started = threadActions.create({
              ...command,
              ...(command.anchor && { anchor: comment.shown(command.anchor) }),
            });
            if (started)
              void threadActions.open(started.key, {
                part: "thread",
                travel: false,
                intent,
              });
            return started;
          },
          threadActions,
          commands: { ...messageCommands, showTask: floatingPanel.showTask },
        }),
        Layer.succeed(ThreadsHere, threadsHere),
        Layer.succeed(PageField, { open: floatingPanel.writeOnPage }),
        // What a widget asks of travel and the walks (host/leaf-services.js).
        Layer.succeed(PageNavigation, {
          navigateToDatum: travel.navigateToDatum,
          restoreSelection: travel.restoreSelection,
          // Goes to a question or task by its id, which is also its row's on a work list:
          // a task at its row's arrival, a question asked in words at its message, and
          // any other where the walk would, from the widget that asks (`caller`).
          openWork: (id, caller) => {
            const item = readWork(readAtom).byId.get(id);
            if (!item) return Promise.resolve(false);
            if (isTask(item)) return workListActions.open(id);
            if (item.thread !== null && answeredInWords(item)) {
              showHeld(item.thread);
              return openPageThread(item.message, {
                part: "message",
                focus: "visible",
              });
            }
            return questionWalk.goToQuestion(item, drawnWidget(caller));
          },
          nextQuestion: (within, caller) => {
            const drawing = drawingOf(caller.scope);
            const region = drawing && elementNamed(readAtom, within, drawing);
            return region ? questionWalk.nextWithin(region) : Promise.resolve(false);
          },
        }),
        Layer.succeed(CommandDispatch, commandDispatch),
        Draw.layer,
        Layer.mergeAll(PageFinder.layer, Aim.layer).pipe(
          Layer.provideMerge(SelectMode.layer),
          Layer.provide(Layer.succeed(Margin, margin)),
        ),
      );
      const heard = Layer.mergeAll(
        // What the owners hear on every page, the keys they offer among it, in the order
        // the reference lists them.
        projectionStamp,
        sampleStepsLayer,
        undo.layer,
        read.layer,
        overlay?.layer ?? Layer.empty,
        threadDestinations.layer,
        restoreSelectionLayer,
        commentLayer,
        threadKeysLayer,
        BoxAct.layer,
        reactionsLayer,
        writingResume.layer,
        trafficWatchLayer,
        revealOnShrink,
        createDataProjection({ placeAgain, refuse: refuseData }),
        ...(offlineInteractive
          ? []
          : [
              touchControlsLayer,
              stampQuestionHere,
              // The page's blanket answers, one row of its controls per outcome.
              questions.bulkAnswers,
              walkPublication,
              // What shows where `c` goes.
              showWhereCommentGoes,
            ]),
        // Every page marks its commented words, previews their threads under the pointer
        // and opens one on a press, whoever draws its margin
        // (annotations/comment-marks.js).
        commentMarksLayer.pipe(
          Layer.provideMerge(
            AnchorPlacement.layer({
              pending: boxAnchor,
              // The paint and aim that stand on the targets placement moves.
              placed: pageShifted,
            }),
          ),
        ),
        keepRepliedThreads,
        // The revision a visible tab showed, sent as the user leaves; the event door
        // keeps a send alive past its document (transport/server-client.js, `postEvent`).
        // Nothing draws it ahead of the answer.
        sinceSeenLayer({
          markSeen: (revision) =>
            delivery.deliverBookkeeping({ kind: "seen", revision }, receiveState),
          versionsShown: (get) => panelShows("versions", get),
          sayLeftDraft: sayLeftDraft(modes, writingResume.resumeDraft),
        }),
        openThreadLayer,
        pressMapItemLayer(actOn),
        visualActionsLayer(comment.commentOn),
        walkKeysLayer(threadWalk, questionWalk.walk),
        pickerLayer,
        searchMarksLayer,
        // The surfaces that give way to page modes, each by its own close.
        Layer.effectDiscard(
          registered(() =>
            modes.onYield(({ views }) => {
              if (views) {
                floatingPanel.yieldToMode();
                margin.closeCard();
              }
              comment.standDown();
              putAwayReactions(true);
            }),
          ),
        ),
        // The presses Leaf takes from the page.
        pointerClaimLayer,
        designModeLayer,
        // The reactions standing in the margin.
        marginReactionsLayer,
        // What the owners hear beyond that on a live page, which an export, with no
        // panel, comments or server, leaves out.
        ...(offlineInteractive
          ? []
          : [
              holdFailedSave,
              selectionLayer,
              pageGeometryLayer,
              overlay?.following ?? Layer.empty,
              read.watching,
              pageMapRow,
              commandReferenceDoors,
            ]),
      ).pipe(
        Layer.provideMerge(
          GoToSequence.layer({
            heldByMode: floatingPanel.heldByMode,
            commentBox: (get) => commentBox(get, threadsHere),
          }),
        ),
        Layer.provideMerge(services),
      );

      // The page's margin (annotations/margin-chrome.js): the overlay's where it presents
      // the page's annotations, which draws threads, and none elsewhere. Each branch of a
      // Feature's choice is held to providing it, which a union of the two would hide.
      const marginChrome = (
        overlay ? overlay.chrome : noMarginChrome
      ) satisfies Layer.Layer<MarginChrome, never, unknown>;
      // An export has no panel for Leaf's icon to open, so it draws the icon hidden; else
      // the seat draws the panel's reading and presses its icon
      // (panel/panel.js, `features`).
      const icon = (
        offlineInteractive ? hiddenIconLayer : floatingPanel.features.icon
      ) satisfies Layer.Layer<IconFeature, never, unknown>;
      // The views the root draws from Features: the widgets' seats, the margin's chrome,
      // the floating panel and Leaf's icon, which draw threads, the comment box and
      // widgets, and so need the owners above. A Feature's Subscriptions, Mounts and
      // Commands run on the Scheduler of the context its Layer is built in, rather than
      // of the root that draws it, so the views are built on Effect UI's sync Scheduler,
      // as the root draws: a seat holds its region from the flush that first draws it
      // (host/widget-seat.js, `makeSeatLayer`), and what the user types in a field
      // reaches its draft in the task they type in. The owners keep the document's async
      // Scheduler (base/effect-runtime.js).
      return Layer.mergeAll(marginChrome, floatingPanel.features.panel, icon).pipe(
        Layer.provideMerge(seatLayer),
        Layer.provide(Layer.succeed(Scheduler.Scheduler, syncScheduler)),
        Layer.provideMerge(heard),
      );
    }),
  );
  return owners.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        anchorTravelLayer(threadDestinations),
        PageMapDoor.layer,
        Walks.layer,
        stateLayer,
        // What reaches the floating panel's view from outside it, which its tellers and
        // the view share (panel/panel-events.js, `viewChannel`).
        viewChannel(PanelActs),
      ).pipe(Layer.provideMerge(PageModes.layer)),
    ),
  );
}
