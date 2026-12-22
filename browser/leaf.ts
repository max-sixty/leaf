/* Leaf runtime boot: validation seams, optional overlay loading, the application, and
   the document's root, which starts the page over what it drew (runtime/page-startup.js).

   Owner construction and application wiring live in runtime/application.ts. The
   maintainer approved keeping the `data-annotations="page"` opt-out allocation
   contract so custom annotation packages can supply their own annotation presentation
   without loading the default overlay. That approval covers the authored opt-out
   behavior and contract, not this boot wiring; a simpler implementation that preserves
   the same contract can replace this code. */
import { registerSampleCommand, onSampleNotice } from "./runtime/host/sample-child.js";
import { inSample } from "./runtime/base/sample-port.js";
import { seatLayer } from "./runtime/host/widget-seat.js";
import { offlineInteractive, annotationMode } from "./runtime/state/context.js";
import { initializeServedDocument } from "./runtime/state/document-identity.js";
import {
  acquireEnvironment,
  coreServicesLayer,
  mountDocument,
} from "./runtime/document-root.js";
import { pageStartup, reportStartupFailure } from "./runtime/page-startup.js";
import { buildPageSource } from "./runtime/records/leaf-root.js";
import { deliveredRoot, pageSourceAtom } from "./runtime/state/page-source.js";
import {
  chromeSheet,
  marksSheet,
  annotationSheets,
} from "./runtime/base/stylesheets.js";
import { ServerClient } from "./runtime/transport/server-client.js";
import { buildDocumentBaseLayer } from "./runtime/base/document-context.js";
import { prepareDocument, warmWidgetModules } from "./runtime/records/widget-loader.js";
import {
  arrivalsOutstanding,
  pageReadiness,
  afterPresentation,
} from "./runtime/readings/presentation.js";
import { renderingState, observePreparations } from "./runtime/base/rendering.js";
import { paintsAsked } from "./runtime/dom/arrivals.js";
import { observeQueuedWork } from "./runtime/lib/queued-work.js";
import { mountApplication } from "./runtime/application.js";
import { beginRead } from "./runtime/host/state-feed.js";
import { presentationStanding } from "./runtime/state/semantic-state.js";
import {
  AtomRegistry,
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Scheduler,
  Scope,
} from "/vendor/effect-ui.js";
import { withDevToolsFrame } from "./runtime/readings/effect-root.js";
import { documentRuntime, syncScheduler } from "./runtime/base/effect-runtime.js";
import { takeInitialDocument } from "./runtime/features/version.js";
import "./runtime/panel/page-about.js";
import { AgeElement } from "./runtime/age.js";
import {
  type MarginChrome,
  noMarginChrome,
} from "./runtime/annotations/margin-chrome.js";
import type { LeafIconFeature } from "./runtime/readings/seat.js";
import { hiddenLeafIconLayer } from "./runtime/readings/authored-tree.js";
import { defineLeafIcon } from "./runtime/panel/leaf-icon.js";
import { nativeLayers } from "./runtime/dom/layer-stack.js";
import { retainUserIntent, restrictUserIntent } from "./runtime/dom/user-intent.js";
import { installMoveSelection } from "./runtime/dom/dom-move.js";
import { holdSelection } from "./runtime/dom/native-selection.js";

// Leaf's selection writer keeps a page selection across `setChildLists`'s moves
// (dom/dom-move.js), installed before the boot draws anything.
installMoveSelection(holdSelection);

// The boot runs in a function, since a compiled module awaits nothing at its top
// level (`js-top-level-await` in src/leaf/source/js_lint.py says why). Its rejection names
// an incomplete startup through the same boundary, wherever boot stopped.
async function boot() {
  if (document.documentElement.hasAttribute("data-lf-outdated")) return;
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
    // Keep `entryScope` open if the registry names another layer: `sameLayer`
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
    if (validationEntry && annotationRenderer) {
      validationEntry.lfFloatingSelections = annotationRenderer.floatingSelections;
      validationEntry.lfAnchorBox = annotationRenderer.anchorBox;
    }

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
    // The page's margin (annotations/margin-chrome.js): the overlay's where it presents
    // the page's annotations, which draws threads, and none elsewhere. Each branch of a
    // Feature's choice is held to providing it, which a union of the two would hide.
    const margin = (
      app.overlay ? app.overlay.chrome : noMarginChrome
    ) satisfies Layer.Layer<MarginChrome, never, unknown>;
    // An export has no panel for Leaf's icon to open, so it draws the icon hidden; else
    // the icon draws the panel's reading and presses the panel's Leaf icon
    // (panel/panel.js, `features`).
    const icon = (
      offlineInteractive ? hiddenLeafIconLayer : app.leafIcon
    ) satisfies Layer.Layer<LeafIconFeature, never, unknown>;
    // The views the root draws from Features: the widgets' seats, the margin's chrome,
    // the floating panel and Leaf's icon, which draw threads, the comment box and
    // widgets, and so need what the application provides. A Feature's Subscriptions,
    // Mounts and Commands run on the Scheduler of the context its Layer is built in,
    // rather than of the root that draws it, so the views are built on Effect UI's sync
    // Scheduler, as the root draws: a seat holds its region from the flush that first
    // draws it (host/widget-seat.js, `makeSeatLayer`), and what the user types in a
    // field reaches its draft in the task they type in. The application's own services,
    // built outside it, keep the document's async Scheduler (base/effect-runtime.js).
    const views = Layer.mergeAll(margin, app.panel, icon).pipe(
      Layer.provideMerge(seatLayer),
      Layer.provide(Layer.succeed(Scheduler.Scheduler, syncScheduler)),
      Layer.provide(app.layer),
    );
    const rootLayer = Layer.mergeAll(app.layer, views, AgeElement).pipe(
      Layer.provideMerge(Layer.succeedContext(baseAndEnv)),
    );
    const { floatingPanel } = app;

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
            let shown: ReturnType<typeof floatingPanel.showForSample> | null = null;
            const show = () => (shown = floatingPanel.showForSample({ thread: id }));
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
    if (!offlineInteractive) defineLeafIcon();
    else document.adoptedStyleSheets = [...document.adoptedStyleSheets, chromeSheet];
    // One root on `<body>` draws the page and, after it, the chrome (document-root.js),
    // within the scope that holds what the application's owners hear, and then starts
    // the page over what it drew (runtime/page-startup.js).
    await mountDocument(
      rootLayer,
      start,
      pageStartup({
        app,
        scripts: initialDocument.scripts,
        initialStateRead,
        recovery: recoverAnchoredCommentBox,
        layoutRead: annotationRenderer?.syncMarginContentLayout,
      }),
      entryScope,
      memoMap,
    );
  } catch (error) {
    reportStartupFailure(error, serverClient);
  }
}

boot().catch((error) => reportStartupFailure(error));
