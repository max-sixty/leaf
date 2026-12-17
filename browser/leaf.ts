/* Leaf runtime boot: document arrival, validation seams, optional overlay loading,
   chrome DOM attachment, owner mounts, and page startup.

   Owner construction and application wiring live in runtime/application.ts. The
   maintainer approved keeping the `data-annotations="page"` opt-out allocation
   contract so custom annotation packages can supply their own annotation presentation
   without loading the default overlay. That approval covers the authored opt-out
   behavior and contract, not this boot wiring; a simpler implementation that preserves
   the same contract can replace this code. */
import { registerSampleCommand, onSampleNotice } from "./runtime/host/sample-child.js";
import { inSample } from "./runtime/base/sample-port.js";
import { seatLayer } from "./runtime/host/widget-seat.js";
import {
  offlineInteractive,
  runtime,
  annotationMode,
} from "./runtime/state/context.js";
import { initializeServedDocument } from "./runtime/state/document-identity.js";
import { chromeRoot, chromeForeground } from "./runtime/base/chrome.js";
import { landingPlace } from "./runtime/readings/reading-place.js";
import { arrive, beginArrival, mountHistory } from "./runtime/records/history.js";
import {
  acquireEnvironment,
  coreServicesLayer,
  mountDocument,
} from "./runtime/document-root.js";
import { buildPageSource } from "./runtime/records/leaf-root.js";
import { deliveredRoot, pageSourceAtom } from "./runtime/state/page-source.js";
import { readNavigationKind } from "./runtime/records/document-arrival.js";
import { entryView } from "./runtime/records/views.js";
import {
  chromeSheet,
  marksSheet,
  annotationSheets,
} from "./runtime/base/stylesheets.js";
import {
  ServerClient,
  type ServerClientService,
} from "./runtime/transport/server-client.js";
import { buildDocumentBaseLayer, getService } from "./runtime/base/document-context.js";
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
import { renderingState, observePreparations } from "./runtime/base/rendering.js";
import { nextFrame } from "./runtime/lib/frame-pass.js";
import { paintsAsked } from "./runtime/dom/arrivals.js";
import { observeQueuedWork } from "./runtime/lib/queued-work.js";
import { mountApplication } from "./runtime/application.js";
import { beginRead, StateFeed } from "./runtime/host/state-feed.js";
import {
  applicationState,
  presentationStanding,
  whenApplicationPresented,
} from "./runtime/state/semantic-state.js";
import { setAnchoringReady } from "./runtime/readings/anchor-resolution.js";
import { refuseBareText } from "./runtime/readings/passages.js";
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
import { urlThreadId, createThreadAddress } from "./runtime/records/thread/address.js";
import type { OpenThread } from "./runtime/records/thread/address.js";
import { commandHintLayer } from "./runtime/readings/key-badges/command-hints.js";
import { marginBarLayer } from "./runtime/features/margin-bars.js";
import { takeInitialDocument } from "./runtime/features/version.js";
import { loadIcon, mountPageStatus } from "./runtime/panel/page-status.js";
import "./runtime/panel/page-about.js";
import { AgeElement } from "./runtime/age.js";
import { panelTriggerLayer } from "./runtime/panel/panel-host.js";
import { definePanelTrigger } from "./runtime/panel/panel-trigger.js";

import { nativeLayers } from "./runtime/dom/layer-stack.js";

import { goToJumps } from "./runtime/panel/page-keys/go-to-sequence.js";
import { mountCapturedKeys } from "./runtime/panel/page-keys/controller.js";
import { declareCommandReference } from "./runtime/panel/page-keys/command-reference.js";
import { declarePageMap } from "./runtime/panel/page-map-dialog.js";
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
import { retainUserIntent, restrictUserIntent } from "./runtime/dom/user-intent.js";
import { installMoveSelection } from "./runtime/dom/dom-move.js";
import { holdSelection } from "./runtime/dom/native-selection.js";

// Leaf's selection writer keeps a page selection across `setChildLists`'s moves
// (dom/dom-move.js), installed before the boot draws anything.
installMoveSelection(holdSelection);

function reportBootFailure(error: unknown, serverClient?: ServerClientService) {
  const reason = `page failed to start: ${error instanceof Error ? error.message : String(error)}`;
  window.lfDocumentLifetime.whenActive(`start ${reason}`, () => {
    window.dispatchEvent(
      new CustomEvent("lf-startup-failed", { detail: { reason, error } }),
    );
    try {
      if (serverClient) serverClient.reportPageError(error, "page failed to start");
      else if (typeof reportError === "function") reportError(error);
    } catch {
      if (typeof reportError === "function") reportError(error);
    }
    applicationState.setReach({ reach: "broken" });
  });
}

// The boot runs in a function, since a compiled module awaits nothing at its top
// level (`js-top-level-await` in src/leaf/source/js_lint.py says why). Its rejection names
// an incomplete startup through the same boundary, wherever boot stopped.
async function boot() {
  initializeServedDocument();
  const entryScope = Scope.makeUnsafe();
  const memoMap = Layer.makeMemoMapUnsafe();
  const coreContext = buildDocumentBaseLayer(
    document,
    coreServicesLayer,
    entryScope,
    memoMap,
  );
  const serverClient = Context.get(coreContext, ServerClient);
  try {
    const initialStateRead = beginRead(coreContext);
    const initialDocument = takeInitialDocument();
    // Keep `entryScope` open if the registry names another generation: `sameLayer`
    // starts `ServerClient`'s source probe to decide and run `location.reload()`.
    if (!(await Effect.runPromiseWith(coreContext)(prepareDocument(initialDocument))))
      return;

    // A published shell may bundle the entry without publishing its source modules beside
    // it. Keep the synchronous validation seam on Leaf's own bootstrap element so render
    // checks can inspect either distribution without turning it into a package API. These
    // scene readings answer different questions: which readiness fact the page has yet to state
    // (`pageReadiness`), how many arrivals it has yet to land (`arrivalsOutstanding`),
    // whether its counted queue or complete finite preparation has
    // settled (`renderingState`), which elements' paints it still owes (`paintsAsked`),
    // which presentation regions it has yet to present (`presentationStanding`),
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
      validationEntry.lfPresentationStanding = presentationStanding;
      validationEntry.lfObserveQueuedWork = observeQueuedWork;
      validationEntry.lfObserveWidgetPreparations = observePreparations;
      validationEntry.lfNativeLayers = nativeLayers;
    }

    // Automatic recovery belongs to this arrival. A press made while its presentation
    // waits owns the page; recovery must not capture a fresh focus intent after that wait.
    const recoverAnchoredCommentBox = retainUserIntent({ since: 0 });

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
      validationEntry.lfFloatingSelections = annotationRenderer.floatingSelections;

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
              devToolsLayer: Layer.Layer<never, never, AtomRegistry.AtomRegistry>;
            };
            return withDevToolsFrame(document, loaded.devToolsLayer);
          }),
          (error) =>
            serverClient.reportPageError(error, "Effect UI DevTools failed to start"),
        )
      : (Context.empty() as Context.Context<never>);
    if (!envContext) return;

    const baseAndEnv = Context.merge(coreContext, envContext);
    const app = mountApplication({ initialDocument, annotationRenderer });
    const withSeats = Layer.mergeAll(
      app.layer,
      seatLayer.pipe(Layer.provide(app.layer)),
    );
    // The overlay's margin chrome (annotations/margin-chrome.js) draws threads, so it
    // needs what the app provides, the seats of their messages' widgets included.
    const appWithSeats = app.overlay
      ? app.overlay.chrome.pipe(Layer.provideMerge(withSeats))
      : withSeats;
    const rootLayer = Layer.mergeAll(
      appWithSeats,
      AgeElement,
      ...(offlineInteractive ? [] : [panelTriggerLayer]),
    ).pipe(Layer.provideMerge(Layer.succeedContext(baseAndEnv)));
    const { version, aim, pageGeometry, designMode, drawingPaint, anchorTravel } = app;
    let chrome!: ReturnType<typeof app.mountChrome>;

    // Where a landing in the document goes, which is version continuity's reading of what is
    // on screen: the owner stands by now and nothing has landed yet.
    declareReading(landingPlace);

    // The sample host binds to this child's owners, rather than importing another
    // window's runtime. This capability is ready before the child presents.
    if (inSample) {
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
            let shown: ReturnType<typeof chrome.floatingPanel.showForSample> | null =
              null;
            const show = () =>
              (shown = chrome.floatingPanel.showForSample({ thread: id }));
            if (!intent.handoff(show)) return false;
            return Boolean(await shown) && intent.available();
          }
          // A page surface asks for the page's drawing first, whatever the panel
          // shows, with the panel as the last resort where the page draws no view.
          return Boolean(
            await app.threadDestinations.openPageThread(id, {
              focus: false,
              travel: false,
              intent,
              reader: "card",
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

    // Publish the initial page before `mountDocument` draws it into `<body>` (so `#fragment`
    // targets and form controls stand on first draw) and start preloading its widget modules.
    warmWidgetModules(initialDocument.fragment);
    documentRuntime.registry.set(
      pageSourceAtom,
      buildPageSource(initialDocument.fragment),
    );
    // A live sample's root draws what its host offered with the port, so it mounts once
    // the host has (bootstrap.js).
    const start = {
      authored: deliveredRoot,
      connection: await window.lfSampleConnection,
    };
    if (!offlineInteractive) {
      definePanelTrigger();
      // One permanent home for the chrome's foreground; none of these live descendants is
      // reparented.
      chromeForeground.append(liveEl);
      chromeRoot.append(marginBarLayer, drawingPaint.layer, chromeForeground);
      // One root on `<body>` draws the page and, after it, the chrome (document-root.js).
      await mountDocument(rootLayer, start, entryScope, memoMap);
      chrome = app.mountChrome();
      const {
        floatingPanel,
        responseSurface,
        reactions,
        targets,
        drawing,
        items,
        commandHints,
        goToSequence,
        liveRepaintPainters,
      } = chrome;
      version.mount();
      mountPageStatus();
      floatingPanel.mount();
      responseSurface.mount();
      reactions.mount();
      targets.mount();
      drawing.mount();
      aim.mount();
      pageGeometry.mount();
      items.mount();
      commandHints.mount();
      app.mountAnnotations();
      app.overlay?.mount();
      // Margin rows insert before the permanent foreground home, so these chips are laid
      // out after every target they name.
      chromeForeground.append(goToJumps, commandHintLayer);
      app.mountRead();
      goToSequence.mountGoToSequence();
      declarePageMap();
      declareCommandReference({
        beforeOpening: () => {
          goToSequence.setGoToSequence(false);
          reactions.setReact(false);
        },
      });
      mountRepaint(liveRepaintPainters);
    } else {
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, chromeSheet];
      await mountDocument(rootLayer, start, entryScope, memoMap);
      chrome = app.mountChrome();
      // Exports retain image inspection, but no page controls. Their other current location is
      // what a widget's own box shows, such as an options group's addition field, and a
      // widget's controls name the keys that reach them there as on a live page.
      mountRepaint(chrome.offlineRepaintPainters);
    }
    const { floatingPanel, responseSurface, reactions, items, writingResume } = chrome;

    mountCapturedKeys();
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

    if (!offlineInteractive) designMode.restore();
    // The entry's `?thread=` (records/thread/address.js).
    // The thread view standing open: the open thread where the floating panel or a
    // margin card draws it (records/thread/destination.js, `drawnAtom`).
    const openThreadAtom: Atom.Atom<OpenThread | null> = Atom.make((get) => {
      const open = app.threadDestinations.drawn(get);
      return open?.at === "primary" || open?.at === "card"
        ? { id: open.id, reader: open.at }
        : null;
    });
    const threadAddress = createThreadAddress({
      shown: openThreadAtom,
      putAway: (list, from) => {
        app.overlay?.inlineThreadView.dismiss();
        return floatingPanel.putThreadAway(list, from);
      },
      openPageThread: (id, options) =>
        app.threadDestinations.openPageThread(id, options),
    });
    mountHistory({
      followFragment: (url) =>
        threadAddress.follow(url) ?? anchorTravel.followFragment(url),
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
    const restoration = offlineInteractive ? null : beginArrival(navigationKind);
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
      const target = (!offlineInteractive && items.arrivalFocusIn(host)) || host;
      if (focused(readAtom) !== target) focusDestination(target, "move");
    };
    const { arrival, landFragment, landArrival, reapplyCarry } = version.installArrival(
      {
        offline: offlineInteractive,
        navigation: navigationKind,
        restoration,
        url: arrivalUrl,
        intent: arrivalIntent,
        threadId: urlThreadId(arrivalUrl),
        landAutofocus,
        releaseInitialFocus: () => recoverAnchoredCommentBox.handoff(releaseFocus),
        wasDraftOpened: () => draftOpened,
      },
    );
    const savedAnchoredCommentBox = offlineInteractive
      ? null
      : responseSurface.pendingAnchoredCommentBox();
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
                yield* Layer.buildWithMemoMap(userViewLayer, memoMap, entryScope).pipe(
                  Effect.provide(baseAndEnv),
                );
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
      repaint();
      app.overlay?.flushLayout();
      landFragment();
      // The geometry readers PRESENTATION replaces run in the turn the stamp above opens
      // interaction, after the landing's synchronous part, rather than after an editor
      // the landing waits for: awaited first, a margin map presented its authored spans.
      const pendingArrival = deferredArrival(
        restoration ? arrive(restoration, landArrival) : landArrival(async () => {}),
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
          : Effect.runPromiseWith(coreContext)(loadIcon).catch((error) =>
              serverClient.reportPageError(error, "tab icon failed to load"),
            ),
      ]);
      if (!upgraded) return;
      // Read native document layout and subscribe annotations to its later changes.
      openDocumentLayout({
        onRead: (changed) => annotationRenderer?.syncMarginContentLayout(changed),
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
        arrival.opensSavedAnchoredCommentBox &&
        recoverAnchoredCommentBox() &&
        responseSurface.openDraft(savedAnchoredCommentBox),
      );
      if (draftOpened) {
        await app.presentThread();
        await responseSurface.fabPositioned();
      }
      responseSurface.updateFab();
      getService(StateFeed).startFeed(presentPage, initialStateRead);
    }

    return await startPage(initialDocument);
  } catch (error) {
    reportBootFailure(error, serverClient);
  }
}

boot().catch((error) => reportBootFailure(error));
