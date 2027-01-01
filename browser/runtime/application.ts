/* The composition root: the Layer that makes the page's owners from one another, and the
   views that draw them.

   Importing this module is inert. leaf.js hands `applicationLayer` the initial document
   and the annotation overlay it loaded, if any, and mounts the document's root with the
   Layer, which holds what each owner hears, such as the document's events and the keys
   it offers, in the root's scope. The page then starts over what the root drew
   (page-startup.js). Other modules reach an owner by its service: records/app-services.js's,
   the page's thread acts (records/thread/actions.js, `ThreadActions`), the margin
   (annotations/overlay.js, `Margin`), and what boot and startup ask (page-startup.js,
   `Application`).

   An owner is a Layer, or an Effect one runs, that asks for the services it uses, and
   this module only composes them. It makes the page's thread acts and the margin
   itself, since each joins modules that no lower one may. The comment box, its modes
   and page geometry are modules that import what they read, and take part only through
   their Layers. Work an owner does on what a view draws binds where the view mounts, as
   the floating panel binds to its box (panel/panel.js, `PanelHost`). The readers and
   the surfaces over the page supply themselves to the thread opening and to travel as
   they stand (records/thread/destination.js; features/anchor-travel.js).

   TODO(2026-12-06): Consolidate chrome custom elements (`LeafText`) into the document's
   root, and retire `AtomRead`, `dom/focus.ts` and `dom/keyboard/`. */
import { windowHoldsCard } from "./readings/content-layout.js";
import { AtomRegistry, Context, Effect, Layer, Scheduler } from "/vendor/effect-ui.js";
import type { AtomRead } from "./base/state-atom.js";
import { deriveEventId } from "./shared/event-id.js";
import { randomId } from "./base/ids.js";
import { sendMessage } from "./records/draft-delivery.js";
import { draftAtom, draftsAtom, draftsOfWidget, loadDraft } from "./records/drafts.js";
import { shutUnanswered, shutUnsent } from "./shared/copied-controls.js";
import { nextRender } from "./lib/frame-pass.js";
import { DocumentConfig, runtimeAtoms } from "./state/context.js";
import { applicationState, sendingPart } from "./state/semantic-state.js";
import { questionScope } from "./state/work/source.js";
import { readWork } from "./records/work/place.js";
import { acceptAll, stampQuestionHere } from "./features/question-view.js";
import { Traffic } from "./transport/traffic.js";
import { ThreadDestinations, Undo, WritingResume } from "./records/app-services.js";
import { syncScheduler } from "./base/effect-runtime.js";
import { Delivery, sendingLayer } from "./host/delivery.js";
import { StateApplication } from "./host/state-application.js";
import { onScreenLayer } from "./host/on-screen.js";
import { readTrackingLayer } from "./host/read-tracking.js";
import { StateFeed } from "./host/state-feed.js";
import { sinceSeenLayer } from "./host/since-seen.js";
import { announceSavedDraft } from "./panel/saved-drafts.js";
import { refuseData, widgetHostLayer } from "./host/widget-host.js";
import { walkPublication } from "./records/walk-position.js";
import { Walks } from "./records/walks.js";
import { ThreadWalk } from "./panel/thread-walk.js";
import { createDataProjection } from "./records/projection/data.js";
import { AnchorPlacement, placeAgain } from "./records/thread/anchor-placement.js";
import { openThreadLayer } from "./host/leaf-services.js";
import { threadNamed, threadStateAtom } from "./records/thread/state.js";
import { datumOf } from "./records/thread/outlets.js";
import { keepRepliedThreads } from "./records/thread/replies.js";
import {
  attachPrimary,
  closeIn,
  drawn,
  keepsWriter,
  threadDestinationsLayer,
} from "./records/thread/destination.js";
import {
  ThreadActions,
  type ActiveComposition,
  type PageThreadsReading,
  type RegionThreadsReading,
  makeThreadActs,
} from "./records/thread/actions.js";
import { readerAt } from "./records/thread/primary-reader.js";
import {
  composeThread as composeThreadAt,
  declareOutletSide,
} from "./records/thread/surfaces.js";
import { threadKeysLayer } from "./records/thread/thread-keys.js";
import {
  nodeInRegion,
  pendingPlacement,
  placedThread,
  readThreads as readPlacementThreads,
  threadsInSection,
  type ThreadRegion,
} from "./records/thread/placement.js";
import { annotationInventory } from "./features/annotation-inventory.js";
import { anchorTravelLayer, returnToThreadCommand } from "./features/anchor-travel.js";
import { Versions, type InitialDocument } from "./features/version.js";
import { holdFailedSave, latestVersionRow } from "./features/version-picker.js";
import { midComposition } from "./annotations/composing/engagement.js";
import {
  boxAnchor,
  boxDraftOnPage,
  boxField,
  boxOnWidget,
  CommentBox,
  commentOfferAtom,
} from "./annotations/composing/box.js";
import { BoxAct } from "./annotations/composing/box-view.js";
import { restoreSelectionCommand } from "./annotations/composing/capture.js";
import {
  commentBox,
  commentLayer,
  showWhereCommentGoes,
} from "./annotations/composing/comment-destination.js";
import { selectionLayer } from "./annotations/composing/page-selection.js";
import { pressedOffLayer } from "./annotations/composing/comment-target.js";
import { heldLayer } from "./annotations/composing/long-press.js";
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
import type { IconFeature } from "./readings/widget-host-feature.js";
import { createPanel } from "./panel/panel.js";
import { PanelActs, viewChannel } from "./panel/panel-events.js";
import { PanelBox } from "./panel/box-motion.js";
import { PanelNav } from "./panel/panel-nav.js";
import { PanelStore } from "./panel/panel-state.js";
import {
  pageMapDoorLayer,
  pageMapRow,
  pressMapItemLayer,
} from "./panel/page-map-dialog.js";
import { walkKeysLayer } from "./panel/page-walk-keys.js";
import { pageNavigationLayer } from "./panel/question-walk.js";
import { GoToSequence } from "./panel/page-keys/go-to-sequence.js";
import {
  commandReferenceRow,
  openReferenceCommand,
} from "./panel/page-keys/command-reference.js";
import { touchControlsLayer } from "./panel/page-keys/touch-controls.js";
import { elementById, leafOwn } from "./readings/passages.js";
import { declareContainerScope } from "./dom/keyboard/key-location.js";
import { panelNodes } from "./panel/panel-nodes.js";
import { TEXT_FIELD } from "./dom/control-selectors.js";
import { focused, onLocationChange } from "./dom/focus.js";
import { takesWords } from "./dom/focus-targets.js";
import { PageModes, hasActivePageModes, isPageModeActive } from "./dom/page-modes.js";
import { registered } from "./lib/effect-helpers.js";
import { retainUserIntent } from "./dom/user-intent.js";
import { readPageSourceIndex } from "./state/widget-output.js";
import { sourceHolds } from "./state/page-source.js";
import { Application } from "./page-startup.js";
import type { Anchor } from "../types/domain.js";
import { immutable } from "./base/snapshot.js";
// Leaf's text field, the editor every comment box draws (records/comment-field.js).
import "./annotations/composing/text-field.js";
import { commandDispatchLayer } from "./records/pending/dispatch.js";
import { undoLayer } from "./records/undo.js";
import { writingResumeLayer } from "./records/draft-resume.js";
import { makeShowTask } from "./panel/work-lists.js";
import type * as AnnotationOverlay from "./annotations/annotation-overlay/index.js";

type ApplicationOptions = {
  initialDocument: InitialDocument;
  annotationRenderer: typeof AnnotationOverlay | null;
};

// Whether the section an anchor names, drawn or not, is `region` or stands in it.
const sectionIn = (get: AtomRead, section: string, region: ThreadRegion) => {
  if (typeof region !== "string" && !("tag" in region))
    return region instanceof Element && region.id === section;
  const id = typeof region === "string" ? region : region.attrs.id;
  return section === id || sourceHolds(readPageSourceIndex(get), region, section);
};

// The comment the user is writing, about the page or a place in `region`: what it is
// about, whether a widget seats its box there, and whether placement finds that exactly.
const readActiveComposition = (
  get: AtomRead,
  region?: ThreadRegion,
): ActiveComposition | null => {
  const anchor = boxDraftOnPage(get)?.anchor;
  if (!anchor) return null;
  const seat = get(commentOfferAtom);
  const pending = pendingPlacement(get);
  if (
    region !== undefined &&
    !(anchor.element && sectionIn(get, anchor.element, region)) &&
    !nodeInRegion(pending?.place ?? null, region)
  )
    return null;
  return Object.freeze({
    anchor: immutable(structuredClone(anchor)) as Anchor,
    seated:
      seat !== null &&
      (region === undefined || nodeInRegion(elementById(seat.outlet), region)),
    exact: pending?.status === "exact",
  });
};
// A widget's reading of the threads (annotations/thread-widgets.ts, `readThreads`), made anew at each
// read. Its lazy getters read through the `get` it was made with, so a widget's
// `inputs` follows only what it reads of them.
function readThreadsWithComposing(get: AtomRead): PageThreadsReading;
function readThreadsWithComposing(
  get: AtomRead,
  region: ThreadRegion,
): RegionThreadsReading;
function readThreadsWithComposing(
  get: AtomRead,
  region?: ThreadRegion,
): PageThreadsReading | RegionThreadsReading {
  if (region === undefined) {
    const page = readPlacementThreads(get);
    return Object.freeze({
      phase: page.phase,
      threads: page.threads,
      get drafted() {
        const state = get(threadStateAtom);
        const words = new Map<string, string>();
        for (const draft of get(draftsAtom)) {
          const thread = draft.part === "reply" && threadNamed(draft.name, state);
          if (thread) words.set(thread.id, get(draftAtom(draft.context))?.text ?? "");
        }
        return words;
      },
      get open() {
        return drawn(get)?.id ?? null;
      },
      get composing() {
        return readActiveComposition(get);
      },
      get commentable() {
        return get(runtimeAtoms.hostAvailable);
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
      return (
        get(runtimeAtoms.hostAvailable) && readPageSourceIndex(get).byId.has(regionId)
      );
    },
  }) satisfies RegionThreadsReading;
}

// Going to write ends the modes (dom/page-modes.js).
const writingEndsModes = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const modes = yield* PageModes;
    const get: AtomRead = (atom) => registry.get(atom);
    yield* registered(() =>
      onLocationChange((at) => {
        if (
          hasActivePageModes(get) &&
          takesWords(at) &&
          (at.matches(TEXT_FIELD) || !leafOwn(at)) &&
          at !== get(boxField) &&
          (!isPageModeActive(get, "changes") ||
            panelNodes(get)?.editorSeat.contains(at))
        )
          modes.leaveAll();
      }),
    );
  }),
);

const trafficWatchLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const traffic = yield* Traffic;
    const stop = traffic.watchPending(sendingPart);
    yield* Effect.addFinalizer(() => Effect.sync(stop));
  }),
);
// A gesture the log has answered, by logging or refusing it, keeps its thread gestured
// until the page has drawn the answer, so no place of the thread takes the gesture's
// own logged words for news to hold back (records/thread/deferred-updates.js). Every surface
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
  const versionsLayer = Versions.layer(initialDocument, {
    midComposition,
    refreshLayout,
  });
  const stateLayer = Layer.mergeAll(
    StateFeed.layer,
    Delivery.layer({ accountRefused: drawnAnswers }),
  ).pipe(
    Layer.provideMerge(
      StateApplication.layer({
        accountPending: (events) =>
          drawnAnswers(events.flatMap(({ attempt }) => attempt ?? [])),
      }),
    ),
    Layer.provideMerge(versionsLayer),
  );

  const owners = Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const threadDestinations = yield* ThreadDestinations;
      const writingResume = yield* WritingResume;
      const registry = yield* AtomRegistry.AtomRegistry;
      const get: AtomRead = (atom) => registry.get(atom);
      const delivery = yield* Delivery;
      const comment = yield* CommentBox;
      const modes = yield* PageModes;
      const panel = yield* PanelStore;
      const showTask = yield* makeShowTask;

      declareContainerScope((get, container) => {
        const held = readWork(get, container).all;
        return held.length === 1 ? questionScope(held[0]!.id) : null;
      });
      if (config.offlineInteractive) {
        window.addEventListener("submit", shutUnsent);
        for (const aim of ["pointerover", "focusin"])
          window.addEventListener(aim, shutUnanswered);
      }

      const overlay = annotationRenderer
        ? yield* Layer.build(annotationRenderer.MarginOverlay.layer)
        : null;
      const margin = overlay ? Context.get(overlay, Margin) : yield* Margin;
      const marginOverlay = overlay
        ? Context.get(overlay, annotationRenderer!.MarginOverlay)
        : null;

      const acts = yield* makeThreadActs;
      const undo = yield* Undo;
      const threadActions = ThreadActions.of({
        readThreads: readThreadsWithComposing,
        composeThread: (caller, datum) =>
          !config.offlineInteractive &&
          composeThreadAt(caller, datum, comment.commentOn),
        pressMark: (widget) => {
          if (margin.pressMark(widget)) return true;
          if (!boxOnWidget(get, widget)) return false;
          comment.putAway();
          return true;
        },
        registerThreadPresentation: (owner, open, keeps) =>
          attachPrimary({ owner, open, reader: readerAt(owner), keeps }),
        closeIn,
        keepsWriter: (at) => keepsWriter(get, at),
        // A widget's `ThreadAction` (`kind: "start"`): posts the comment, then lands the
        // user on the thread it starts as a send from Leaf's own comment box does
        // (annotations/composing/box.js), with the page left where it stands, and
        // only while the user hasn't moved on. A reader that keeps the user in its box
        // shows the thread with focus left there.
        startThread: (caller, command) => {
          const intent = retainUserIntent();
          const { attempt = randomId() } = command;
          const from =
            command.attempt &&
            draftsOfWidget(get, caller.id).find(
              (ctx) => loadDraft(ctx)?.attempt === attempt,
            );
          if (command.attempt && !from) return null;
          const create = () =>
            acts.create({
              ...command,
              attempt,
              ...(command.anchor && { anchor: comment.shown(command.anchor) }),
            })?.delivery;
          const delivery = from
            ? sendMessage(from, () => true, create)?.delivery
            : create();
          if (!delivery) return null;
          if (from)
            undo.retainGesture(attempt, {
              wrote: { ctx: from, text: command.text ?? "" },
            });
          void acts.open(deriveEventId(attempt), {
            part: "thread",
            travel: false,
            scroll: windowHoldsCard(),
            focus: !keepsWriter(get, focused(get)),
            intent,
          });
          return delivery;
        },
        threadActions: acts,
        commands: {
          reply: { actions: acts },
          reaction: { actions: acts },
          resolution: {
            actions: acts,
            undo,
            scope: yield* Effect.scope,
          },
          showTask,
        },
      });
      // The outlet the open box stands in, by the id its element wears.
      declareOutletSide((get) => get(commentOfferAtom)?.outlet ?? null);
      const floatingPanel = yield* createPanel.pipe(
        Effect.provideService(ThreadActions, threadActions),
      );

      // The owners the Layers below reach.
      const services = Layer.mergeAll(
        Layer.succeed(Application, { floatingPanel }),
        Layer.succeed(Margin, margin),
        Layer.succeed(ThreadActions, threadActions),
        Draw.layer,
        Layer.mergeAll(PageFinder.layer, Aim.layer).pipe(
          Layer.provideMerge(SelectMode.layer),
          Layer.provide(Layer.succeed(Margin, margin)),
        ),
      );
      const heard = Layer.mergeAll(
        // What the owners hear on every page.
        marginOverlay?.layer ?? Layer.empty,
        restoreSelectionCommand,
        returnToThreadCommand,
        openReferenceCommand,
        commentLayer(floatingPanel.writeOnPage),
        threadKeysLayer,
        BoxAct.layer,
        reactionsLayer,
        trafficWatchLayer,
        revealOnShrink,
        createDataProjection({ placeAgain, refuse: refuseData }),
        ...(config.offlineInteractive
          ? []
          : [
              touchControlsLayer,
              stampQuestionHere,
              // The page's blanket answers, one row of its controls per outcome.
              acceptAll,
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
            delivery.deliverBookkeeping({ kind: "seen", revision }),
          versionsShown: (get) => panel.shows("versions", get),
          announceSavedDraft: announceSavedDraft(
            panel,
            modes,
            writingResume.resumeDraft,
          ),
        }),
        onScreenLayer,
        openThreadLayer,
        pressMapItemLayer,
        visualActionsLayer(comment.commentOn),
        walkKeysLayer,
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
              comment.dismiss();
              putAwayReactions(true);
            }),
          ),
        ),
        writingEndsModes,
        // The presses Leaf takes from the page.
        pointerClaimLayer,
        designModeLayer,
        // The reactions standing in the margin.
        marginReactionsLayer,
        // What the owners hear beyond that on a live page, which an export, with no
        // panel, comments or server, leaves out.
        ...(config.offlineInteractive
          ? []
          : [
              holdFailedSave,
              latestVersionRow,
              selectionLayer,
              heldLayer,
              pressedOffLayer,
              pageGeometryLayer,
              marginOverlay?.following ?? Layer.empty,
              pageMapRow,
              commandReferenceRow,
            ]),
      ).pipe(
        Layer.provideMerge(
          GoToSequence.layer({
            heldByMode: floatingPanel.heldByMode,
            commentBox: (get) => commentBox(get, threadDestinations),
          }),
        ),
        Layer.provideMerge(services),
      );

      // The page's margin (annotations/margin-chrome.js): the overlay's where it presents
      // the page's annotations, which draws threads, and none elsewhere. Each branch of a
      // Feature's choice is held to providing it, which a union of the two would hide.
      const marginChrome = (
        marginOverlay ? marginOverlay.chrome : noMarginChrome
      ) satisfies Layer.Layer<MarginChrome, never, unknown>;
      // An export has no panel for Leaf's icon to open, so it draws the icon hidden; else
      // the seat draws the panel's reading and presses its icon
      // (panel/panel.js, `features`).
      const icon = (
        config.offlineInteractive ? hiddenIconLayer : floatingPanel.features.icon
      ) satisfies Layer.Layer<IconFeature, never, unknown>;
      // The views the root draws from Features: the widgets' seats, the margin's chrome,
      // the floating panel and Leaf's icon, which draw threads, the comment box and
      // widgets, and so need the owners above. A Feature's Subscriptions, Mounts and
      // Commands run on the Scheduler of the context its Layer is built in, rather than
      // of the root that draws it, so the views are built on Effect UI's sync Scheduler,
      // as the root draws: a seat holds its region from the flush that first draws it
      // (host/widget-host.js, `makeWidgetHostLayer`), and what the user types in a field
      // reaches its draft in the task they type in. The owners keep the document's async
      // Scheduler (base/effect-runtime.js).
      return Layer.mergeAll(marginChrome, floatingPanel.features.panel, icon).pipe(
        Layer.provideMerge(widgetHostLayer),
        Layer.provide(Layer.succeed(Scheduler.Scheduler, syncScheduler)),
        Layer.provideMerge(heard),
      );
    }),
  );
  return owners.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        pageNavigationLayer,
        ThreadWalk.layer,
        readTrackingLayer,
        commandDispatchLayer,
      ),
    ),
    Layer.provideMerge(undoLayer),
    Layer.provideMerge(writingResumeLayer),
    Layer.provideMerge(
      Layer.mergeAll(
        anchorTravelLayer.pipe(
          Layer.provideMerge(
            threadDestinationsLayer({ threadIdsAt: annotationInventory.threadIdsAt }),
          ),
        ),
        pageMapDoorLayer,
        Walks.layer,
        sendingLayer.pipe(Layer.provideMerge(stateLayer)),
        // What reaches the floating panel's view from outside it, which its tellers and
        // the view share (panel/panel-events.js, `viewChannel`).
        viewChannel(PanelActs),
        Layer.mergeAll(PanelBox.layer, PanelNav.layer).pipe(
          Layer.provideMerge(PanelStore.layer),
        ),
      ).pipe(Layer.provideMerge(PageModes.layer)),
    ),
  );
}
