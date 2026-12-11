/* Leaf runtime boot: document arrival, validation seams, optional overlay loading,
   chrome DOM attachment, owner mounts, and page startup.

   Owner construction and application wiring live in runtime/application.ts. The
   maintainer approved keeping the `data-annotations="page"` opt-out allocation
   contract so custom annotation packages can supply their own annotation presentation
   without loading the default overlay. That approval covers the authored opt-out
   behavior and contract, not this boot wiring; a simpler implementation that preserves
   the same contract can replace this code. */
import {
  registerSampleCommand,
  onSampleNotice,
} from "./runtime/host/sample-child.js";
import "./runtime/stage-integration.js";
import { seatLayer } from "./runtime/host/widget-seat.js";
import {
  offlineInteractive,
  runtime,
  annotationMode,
} from "./runtime/state/context.js";
import { initializeServedDocument } from "./runtime/state/document-identity.js";
import { chromeRoot, chromeForeground } from "./runtime/base/chrome.js";
import { landingPlace } from "./runtime/readings/reading-place.js";
import {
  arrive,
  beginArrival,
  mountHistory,
} from "./runtime/records/history.js";
import {
  acquireEnvironment,
  coreServicesLayer,
  mountDocument,
} from "./runtime/document-root.js";
import { buildPageSource } from "./runtime/records/leaf-root.js";
import {
  pageBodyAttributesAtom,
  pageSourceAtom,
} from "./runtime/state/page-source.js";
import { readNavigationKind } from "./runtime/records/document-arrival.js";
import { entryView } from "./runtime/records/views.js";
import { holdArrivingBounds } from "./runtime/readings/bounds.js";
import {
  chromeSheet,
  marksSheet,
  annotationSheets,
} from "./runtime/base/stylesheets.js";
import {
  LayerClient,
  type LayerClientService,
} from "./runtime/transport/layer-client.js";
import {
  buildDocumentBaseLayer,
  getService,
} from "./runtime/base/document-context.js";
import {
  prepareDocument,
  upgradeWidgets,
  warmWidgetModules,
} from "./runtime/records/widget-loader.js";
import {
  markPagePresented,
  markPageUpgraded,
  whenArrived,
  arrivalsOutstanding,
  pageReadiness,
  announcePageInterface,
  afterPresentation,
  deferredArrival,
  PRESENTATION,
} from "./runtime/readings/presentation.js";
import { pagePresented } from "./runtime/base/page-paint.js";
import {
  renderingState,
  observePreparations,
} from "./runtime/base/rendering.js";
import { nextFrame } from "./runtime/lib/frame-pass.js";
import { paintsAsked } from "./runtime/dom/arrivals.js";
import { observeQueuedWork } from "./runtime/lib/queued-work.js";
import { mountApplication } from "./runtime/application.js";
import { beginRead, StateFeed } from "./runtime/host/state-feed.js";
import {
  applicationState,
  whenApplicationPresented,
} from "./runtime/state/semantic-state.js";
import { fabBar } from "./runtime/annotations/composing/selection.js";
import { targetPickerHintLayer } from "./runtime/annotations/composing/target-picker.js";
import { setAnchoringReady } from "./runtime/readings/anchor-resolution.js";
import { refuseBareText } from "./runtime/readings/passages.js";
import { aimLayer } from "./runtime/readings/target-paint.js";
import {
  Atom,
  AtomRegistry,
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Scope,
} from "/vendor/effect-ui.js";
import { withDevToolsFrame } from "./runtime/readings/effect-root.js";
import { documentRuntime } from "./runtime/base/effect-runtime.js";
import {
  THREAD_PARAM,
  createThreadAddress,
} from "./runtime/records/thread/address.js";
import type { OpenThread } from "./runtime/records/thread/address.js";
import { commandHintLayer } from "./runtime/readings/key-badges/command-hints.js";
import { inspectEl, legendRoot } from "./runtime/annotations/design.js";
import { marginBarLayer } from "./runtime/features/margin-bars.js";
import { restoreUserView } from "./runtime/state/restore-state.js";
import { restoreAnnotations } from "./runtime/annotations/annotation-layer.js";
import { restoreThreadsInPanel } from "./runtime/records/thread/threads-in-panel.js";
import {
  sourceAttributes,
  takeInitialDocument,
} from "./runtime/features/version.js";
import { loadIcon, mountPageStatus } from "./runtime/panel/page-status.js";
import "./runtime/panel/page-about.js";
import { AgeElement } from "./runtime/age.js";

import { nativeLayers } from "./runtime/dom/layer-stack.js";
import { mountPreviews } from "./runtime/annotations/preview.js";

import {
  goToHintLayer,
  goToJumps,
} from "./runtime/panel/page-keys/go-to-sequence.js";
// The page's own keyboard parts join the register as this module evaluates; every other
// owner contributes its own as it is constructed in `mountApplication`.
import { declareCurrentLocation } from "./runtime/panel/page-keys/page.js";
import { mountKeyboard } from "./runtime/panel/page-keys/controller.js";
import { declareCommandReference } from "./runtime/panel/page-keys/command-reference.js";
import { paintKeys } from "./runtime/dom/keyboard/scopes.js";
import { mountRepaint, repaint } from "./runtime/dom/repaint.js";
import {
  openDocumentLayout,
  readDocumentHeaders,
} from "./runtime/readings/content-layout.js";
import { declareReading, releaseFocus } from "./runtime/dom/focus-layers.js";
import { focusDestination, focused } from "./runtime/dom/focus.js";
import { drawn } from "./runtime/dom/focus-targets.js";
import { readAtom } from "./runtime/base/state-atom.js";
import { inChrome } from "./runtime/base/ui-marks.js";
import { liveEl, Notifications } from "./runtime/transport/notifications.js";
import { mediaViewer } from "./runtime/records/media.js";
import {
  retainUserIntent,
  restrictUserIntent,
} from "./runtime/dom/user-intent.js";
import { installMoveSelection } from "./runtime/dom/dom-move.js";
import { holdSelection } from "./runtime/dom/native-selection.js";

// Leaf's selection writer keeps a page selection across `setChildLists`'s moves
// (dom/dom-move.js), installed before the boot draws anything.
installMoveSelection(holdSelection);

function reportBootFailure(error: unknown, layerClient?: LayerClientService) {
  const reason = `page failed to start: ${error instanceof Error ? error.message : String(error)}`;
  window.lfDocumentLifetime.whenActive(`start ${reason}`, () => {
    window.dispatchEvent(
      new CustomEvent("lf-startup-failed", { detail: { reason, error } }),
    );
    try {
      if (layerClient)
        layerClient.reportPageError(error, "page failed to start");
      else if (typeof reportError === "function") reportError(error);
    } catch {
      if (typeof reportError === "function") reportError(error);
    }
    applicationState.setReach({ reach: "broken" });
  });
}

// The boot runs in a function, since a compiled module awaits nothing at its top
// level (`topLevelAwaitRule` in eslint.config.mjs says why). Its rejection names
// an incomplete startup through the same boundary, wherever boot stopped.
async function boot() {
  await document.documentElement.lfSample?.ready;
  initializeServedDocument();
  const entryScope = Scope.makeUnsafe();
  const memoMap = Layer.makeMemoMapUnsafe();
  const coreContext = buildDocumentBaseLayer(
    document,
    coreServicesLayer,
    entryScope,
    memoMap,
  );
  const layerClient = Context.get(coreContext, LayerClient);
  try {
    const initialStateRead = beginRead(coreContext);
    const initialDocument = takeInitialDocument();
    // Keep `entryScope` open if the registry names another generation: `sameLayer`
    // starts `LayerClient`'s source probe to decide and run `location.reload()`.
    if (!(await prepareDocument(initialDocument, layerClient))) return;
    holdArrivingBounds();

    // A published shell may bundle the entry without publishing its source modules beside
    // it. Keep the synchronous validation seam on Leaf's own bootstrap element so render
    // checks can inspect either distribution without turning it into a package API. These
    // scene readings answer different questions: which readiness fact the page has yet to state
    // (`pageReadiness`), how many arrivals it has yet to land (`arrivalsOutstanding`),
    // whether its counted queue or complete finite preparation has
    // settled (`renderingState`), which elements' paints it still owes (`paintsAsked`),
    // and which native layers expose reading and controls.
    // Job lifecycle tracing binds at enqueue without replacing any rendering callback, and
    // widget preparation tracing at each declaration and its settlement.
    const validationEntry = [...document.scripts].find((script) =>
      script.hasAttribute("data-lf-entry"),
    );
    if (validationEntry) {
      validationEntry.lfReadiness = pageReadiness;
      validationEntry.lfArrivalsOutstanding = arrivalsOutstanding;
      validationEntry.lfRenderingState = renderingState;
      validationEntry.lfPaintsAsked = paintsAsked;
      validationEntry.lfObserveQueuedWork = observeQueuedWork;
      validationEntry.lfObserveWidgetPreparations = observePreparations;
      validationEntry.lfNativeLayers = nativeLayers;
    }

    // Automatic recovery belongs to this arrival. A press made while its presentation
    // waits owns the page; recovery must not capture a fresh focus intent after that wait.
    const recoverComposer = retainUserIntent({ since: 0 });

    // This declaration belongs to the executable document lifetime. The revision capture
    // includes it in executable identity, so selecting another presentation retires this
    // module graph through the ordinary document replacement and draft carry owners.
    const overlaySelected = annotationMode === "overlay";
    let annotationRenderer:
      | typeof import("./runtime/annotations/annotation-overlay/index.js")
      | null = null;
    if (overlaySelected) {
      const overlayExit = await Effect.runPromise(
        Effect.forkIn(
          Effect.promise(
            () => import("./runtime/annotations/annotation-overlay/index.js"),
          ),
          entryScope,
        ).pipe(Effect.flatMap(Fiber.await)),
      );
      if (Exit.isFailure(overlayExit)) {
        if (Cause.hasInterruptsOnly(overlayExit.cause)) return;
        throw Cause.squash(overlayExit.cause);
      }
      annotationRenderer = overlayExit.value;
    }
    if (validationEntry && annotationRenderer)
      validationEntry.lfFloatingSelections =
        annotationRenderer.floatingSelections;

    // Opt-in developer preview (`leaf-dev preview --devtools`): dynamically load and
    // acquire the preview-served `@effect/ui-devtools` layer in a scope-owned fiber before
    // publishing the complete document root Layer once. Shipped pages emit no
    // `effect-ui-devtools` meta tag and carry no DevTools library.
    const devToolsMeta = document.querySelector<HTMLMetaElement>(
      'meta[name="effect-ui-devtools"]',
    );
    const envContext = devToolsMeta
      ? await acquireEnvironment(
          entryScope,
          memoMap,
          coreContext,
          Effect.gen(function* () {
            const clientUrl = yield* Effect.sync(
              () => JSON.parse(devToolsMeta.content).client as string,
            );
            const loaded = (yield* Effect.promise(() => import(clientUrl))) as {
              devToolsLayer: Layer.Layer<
                never,
                never,
                AtomRegistry.AtomRegistry
              >;
            };
            return withDevToolsFrame(document, loaded.devToolsLayer);
          }),
          (error) =>
            layerClient.reportPageError(
              error,
              "Effect UI DevTools failed to start",
            ),
        )
      : (Context.empty() as Context.Context<never>);
    if (!envContext) return;

    const baseAndEnv = Context.merge(coreContext, envContext);
    const app = mountApplication({ initialDocument, annotationRenderer });
    const appWithSeats = Layer.mergeAll(
      app.layer,
      seatLayer.pipe(Layer.provide(app.layer)),
    );
    const rootLayer = Layer.mergeAll(appWithSeats, AgeElement).pipe(
      Layer.provideMerge(Layer.succeedContext(baseAndEnv)),
    );
    const {
      version,
      aim,
      anchorPaint,
      anchorControls,
      pageGeometry,
      designMode,
      drawingPaint,
      anchorTravel,
    } = app;
    let chrome!: ReturnType<typeof app.mountChrome>;

    // Where a landing in the document goes, which is version continuity's reading of what is
    // on screen. Declared beside the let-go that uses it, for the same reason: the owner
    // stands by now and nothing has read the register yet.
    declareReading(landingPlace);

    // The let-go's external readings stand by now, so the scope is declared before anything
    // reads the register.
    declareCurrentLocation({ pageState: app.hasPageState });

    // The sample host binds to this child's owners, rather than importing another
    // window's runtime. This capability is ready before the child presents.
    if (document.documentElement.lfSample) {
      let viewOperation: AbortController | undefined;
      onSampleNotice("cancel-view", () => viewOperation?.abort());
      registerSampleCommand("thread", async ({ id, surface }) => {
        viewOperation?.abort();
        viewOperation = new AbortController();
        const { signal } = viewOperation;
        const retained = retainUserIntent({ available: () => !signal.aborted });
        // A host view never takes focus, but newer child input still supersedes it.
        const intent = restrictUserIntent(retained, retained);
        // The host's usable interface includes comments while history still loads.
        // Selecting a saved conversation needs the child's authoritative reading.
        return afterPresentation(async () => {
          if (!intent()) return false;
          if (surface === "panel") {
            let shown: ReturnType<
              typeof chrome.floatingPanel.showForSample
            > | null = null;
            const show = () =>
              (shown = chrome.floatingPanel.showForSample({ thread: id }));
            if (!intent.handoff(show)) return false;
            return Boolean(await shown) && intent.available();
          }
          return Boolean(
            await app.threadDestinations.openPageThread(id, {
              focus: false,
              travel: false,
              intent,
            }),
          );
        });
      });
    }

    document.adoptedStyleSheets = [
      ...document.adoptedStyleSheets,
      ...(offlineInteractive ? [] : [...annotationSheets, chromeSheet]),
      marksSheet,
    ];

    // Publish the initial body before `mountDocument` draws `<body>` (so `#fragment` targets
    // and form controls stand on first draw) and start preloading its widget modules.
    warmWidgetModules(initialDocument.fragment);
    documentRuntime.registry.set(
      pageBodyAttributesAtom,
      sourceAttributes(initialDocument.source),
    );
    documentRuntime.registry.set(
      pageSourceAtom,
      buildPageSource(initialDocument.fragment),
    );
    if (!offlineInteractive) {
      // One permanent home for the chrome's foreground; none of these live descendants is
      // reparented.
      chromeForeground.append(aimLayer, liveEl, mediaViewer, inspectEl);
      chromeRoot.append(
        legendRoot,
        marginBarLayer,
        drawingPaint.layer,
        fabBar,
        chromeForeground,
      );
      // One root over `<html>` draws the body and, after it, the chrome (document-root.js).
      await mountDocument(rootLayer, entryScope, memoMap);
      chrome = app.mountChrome();
      const {
        floatingPanel,
        responseSurface,
        reactions,
        targets,
        drawing,
        pageMapDialog,
        items,
        commandHints,
        goToSequence,
        liveRepaintPainters,
      } = chrome;
      version.mount();
      mountPageStatus();
      floatingPanel.mount(chromeForeground);
      responseSurface.mount();
      reactions.mount();
      targets.mount();
      drawing.mount();
      aim.mount();
      anchorPaint.mount();
      anchorControls.mount();
      pageGeometry.mount();
      pageMapDialog.mount(chromeForeground);
      items.mount();
      commandHints.mount();
      app.mountAnnotations();
      app.overlay?.mount();
      // Margin rows insert before the permanent foreground home, so these chips are laid
      // out after every target they name.
      chromeForeground.append(
        goToJumps,
        goToHintLayer,
        commandHintLayer,
        targetPickerHintLayer,
      );
      app.mountRead();
      goToSequence.mountGoToSequence();
      declareCommandReference({
        beforeOpening: () => {
          goToSequence.setGoToSequence(false);
          reactions.setReact(false);
        },
      });
      mountRepaint(liveRepaintPainters);
    } else {
      document.adoptedStyleSheets = [
        ...document.adoptedStyleSheets,
        chromeSheet,
      ];
      chromeRoot.append(mediaViewer);
      await mountDocument(rootLayer, entryScope, memoMap);
      chrome = app.mountChrome();
      // Exports retain image inspection, but no page controls. Their other current location is
      // what a widget's own box shows, such as an options group's addition field, and a
      // widget's controls name the keys that reach them there as on a live page.
      mountRepaint(chrome.offlineRepaintPainters);
    }
    const {
      floatingPanel,
      responseSurface,
      reactions,
      items,
      writingResume,
      goToSequence,
    } = chrome;
    // Exports keep previews too: a gloss or a timeline's marks say theirs there as well.
    mountPreviews(chromeRoot);

    // Widget commands belong to interactive documents, including offline exports.
    // The register admits page and chrome commands only in a live document.
    mountKeyboard({
      goToSequenceActive: goToSequence.goToSequenceActive,
      setGoToSequence: goToSequence.setGoToSequence,
      reactArmed: reactions.isReactArmed,
      setReact: reactions.setReact,
    });
    // A page declared failed (`lf-startup-failed`) is its readable fallback from then on
    // (prepaint.js) and never presents, though a later state answer asks it to. A page
    // whose module staged words it cannot read (readings/passages.js, `refusesBareText`) reads past
    // them afterwards, and presented, it would pass for a page whose widgets work.
    let startupFailed = false;
    window.addEventListener("lf-startup-failed", () => (startupFailed = true), {
      once: true,
    });

    // The document's arrival kind and initial URL, read before widgets add display
    // fragments or startup normalizes initial focus.
    const navigationKind = readNavigationKind();
    const arrivalUrl = new URL(location.href);

    if (!offlineInteractive) {
      restoreUserView({ setDesignMode: designMode.setActive });
      restoreAnnotations();
      restoreThreadsInPanel();
    }
    // The entry's `?thread=` (records/thread/address.js).
    // The thread view standing open: the panel's, else a margin card's.
    const cardThreadAtom = app.overlay?.threadPreview.shownAtom ?? null;
    const openThreadAtom: Atom.Atom<OpenThread | null> = Atom.make((get) => {
      const panel = get(floatingPanel.shownThreadAtom);
      if (panel) return { id: panel, reader: "primary" as const };
      const card = cardThreadAtom ? get(cardThreadAtom) : null;
      return card ? { id: card, reader: "card" as const } : null;
    });
    const threadAddress = createThreadAddress({
      shown: openThreadAtom,
      putAway: (list, from, intent) => {
        app.overlay?.threadPreview.close();
        return floatingPanel.putThreadAway(list, from, intent);
      },
      openPageThread: (id, options) =>
        app.threadDestinations.openPageThread(id, options),
    });
    mountHistory({
      followFragment: anchorTravel.followFragment,
      returnToFragment: anchorTravel.returnToFragment,
      view: entryView,
      thread: {
        claim: threadAddress.claim,
        open: () => documentRuntime.registry.get(openThreadAtom),
        focusTarget: (id, part) =>
          app.threadDestinations.threadFocusTarget(id, { part }),
        name: threadAddress.name,
      },
      list: () => floatingPanel.listShown(),
      // A draft's box opens where the user stands, as the walk or Resume writing opened it,
      // with the user on the box, in its words or on a control inside it.
      draft: (key, intent) =>
        key.box && !key.control
          ? writingResume.showDraft(key.draft, { travel: false, intent })
          : writingResume.resumeDraft(key.draft, {
              travel: false,
              intent,
              ...(key.caret && { caret: key.caret }),
              ...(key.control && { control: key.control }),
            }),
      controls: version.captureControls,
    });
    // The document's one arrival (records/document-arrival.js; records/history.js,
    // `beginArrival`), whose intent every route it starts runs under, and which the handoff
    // of a reload Leaf asked for joins (features/version.js, `installArrival`).
    const restoration = offlineInteractive
      ? null
      : beginArrival(navigationKind);
    const arrivalIntent = restoration?.intent ?? retainUserIntent({ since: 0 });
    let draftOpened = false;
    const landAutofocus = () => {
      let host: Element | null = null;
      for (const candidate of document.querySelectorAll("[autofocus]")) {
        if (!inChrome(candidate) && drawn(candidate)) {
          host = candidate;
          break;
        }
      }
      if (!host) return;
      const target =
        (!offlineInteractive && items.arrivalFocusIn(host)) || host;
      if (focused(readAtom) !== target) focusDestination(target, "move");
    };
    const { arrival, landFragment, landArrival, reapplyCarry } =
      version.installArrival({
        offline: offlineInteractive,
        navigation: navigationKind,
        restoration,
        url: arrivalUrl,
        intent: arrivalIntent,
        threadId: arrivalUrl.searchParams.get(THREAD_PARAM),
        landAutofocus,
        releaseInitialFocus: () => recoverComposer.handoff(releaseFocus),
        wasDraftOpened: () => draftOpened,
      });
    const savedComposer = offlineInteractive
      ? null
      : responseSurface.pendingComposer();
    threadAddress.followOpenThread();
    const threadArrive = threadAddress.arrive(arrivalIntent, arrival.thread);
    // The arrival holds its work until it has run (records/history.js, `run`).
    const arriving = (work: () => PromiseLike<unknown>) =>
      restoration ? restoration.run(work) : work();
    if (threadArrive) void arriving(() => afterPresentation(threadArrive));

    async function presentPage() {
      // Saved state gates state-dependent interaction, not the commenting interface.
      const presentable = () =>
        applicationState.peek().phase !== "waiting" &&
        !pagePresented() &&
        !startupFailed;
      if (!presentable()) return;
      await whenApplicationPresented();
      if (!presentable()) return;
      markPagePresented();
      // Optional author context begins after the presented frame. It neither imports
      // checks nor takes geometry on the path that gives the reader the page.
      if (!offlineInteractive)
        nextFrame(() => {
          Effect.runFork(
            Effect.forkIn(
              Effect.gen(function* () {
                const { userViewLayer } = yield* Effect.promise(
                  () => import("./runtime/panel/user-view.js"),
                );
                yield* Layer.buildWithMemoMap(
                  userViewLayer,
                  memoMap,
                  entryScope,
                ).pipe(Effect.provide(baseAndEnv));
              }).pipe(Effect.ignore),
              entryScope,
            ),
          );
        });
      void arriving(() => whenArrived().then(landFragment));
      if (offlineInteractive) {
        landFragment();
        void landArrival(async () => {});
        document.dispatchEvent(new Event(PRESENTATION));
        return;
      }
      paintKeys();
      repaint();
      app.overlay?.flushLayout();
      landFragment();
      // The geometry readers PRESENTATION replaces run in the turn the stamp above opens
      // interaction, after the landing's synchronous part, rather than after an editor
      // the landing waits for: awaited first, a margin map presented its authored spans.
      const pendingArrival = deferredArrival(
        restoration
          ? arrive(restoration, landArrival)
          : landArrival(async () => {}),
      );
      document.dispatchEvent(new Event(PRESENTATION));
      await pendingArrival;
      if (arrival.showsUpdatedNotice(runtime.currentRevision))
        getService(Notifications).notice(`Updated to ${runtime.currentLabel}`, {
          background: true,
        });
    }

    // The served source comes in as an argument: boot's closures share one scope, so one
    // that named it would hold it, and every node a revision has since removed, for as
    // long as the page stands.
    async function startPage(captured: typeof initialDocument) {
      // Measure any sticky page header before widget modules fetch so workspace views
      // fill the exact remaining viewport height from first paint.
      readDocumentHeaders();
      const [upgraded] = await Promise.all([
        upgradeWidgets({
          initialDocument: captured,
          buildReactionBar: () =>
            offlineInteractive
              ? undefined
              : reactions.buildReactBar({
                  withdrawReaction: app.withdraw,
                  postReaction: app.post,
                }),
          afterScripts: reapplyCarry,
        }),
        offlineInteractive
          ? Promise.resolve()
          : loadIcon().catch((error) =>
              layerClient.reportPageError(error, "tab icon failed to load"),
            ),
      ]);
      if (!upgraded) return;
      // Read native document layout and subscribe annotations to its later changes.
      openDocumentLayout({
        onRead: (changed) =>
          annotationRenderer?.syncMarginContentLayout(changed),
      });
      if (!offlineInteractive) {
        items.buildBulkAnswers();
        repaint();
      }
      announcePageInterface();
      landFragment();
      // Comments name the shown document, not the private history still loading. Its
      // widgets and words are now settled; prepare the anchor-dependent chrome before
      // opening keyboard capture, so malformed coordinates never become controls.
      setAnchoringReady(true);
      try {
        await app.presentThread();
        await whenApplicationPresented();
      } catch (error) {
        setAnchoringReady(false);
        throw error;
      }
      refuseBareText();
      markPageUpgraded();
      // Restoring an editor requires a visible destination. Its placement certifies
      // drawn content, so it cannot be a prerequisite for revealing the page itself.
      draftOpened = Boolean(
        arrival.opensSavedComposer &&
        recoverComposer() &&
        responseSurface.openDraft(savedComposer),
      );
      if (draftOpened) {
        await app.presentThread();
        await responseSurface.fabPositioned();
      }
      anchorControls.publishVisualActions();
      responseSurface.updateFab();
      paintKeys();
      getService(StateFeed).startFeed(presentPage, initialStateRead);
    }

    return await startPage(initialDocument);
  } catch (error) {
    reportBootFailure(error, layerClient);
  }
}

boot().catch((error) => reportBootFailure(error));
