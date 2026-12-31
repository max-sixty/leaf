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
import { DocumentConfig } from "./runtime/state/context.js";
import { initializeServedDocument } from "./runtime/state/document-identity.js";
import {
  acquireEnvironment,
  coreServicesLayer,
  mountDocument,
} from "./runtime/document-root.js";
import {
  Application,
  pageStartup,
  reporting,
  reportStartupFailure,
} from "./runtime/page-startup.js";
import { buildPageSource } from "./runtime/records/leaf-root.js";
import { deliveredRoot, pageSourceAtom } from "./runtime/state/page-source.js";
import {
  chromeSheet,
  marksSheet,
  annotationSheet,
  loadSheets,
} from "./runtime/base/stylesheets.js";
import {
  ServerClient,
  type ServerClientService,
} from "./runtime/transport/server-client.js";
import { buildDocumentBaseLayer } from "./runtime/base/document-context.js";
import { prepareDocument, warmWidgetModules } from "./runtime/records/widget-loader.js";
import {
  arrivalsOutstanding,
  pageReadiness,
  afterPresentation,
} from "./runtime/readings/presentation.js";
import { renderingState, observePreparations } from "./runtime/base/rendering.js";
import { paintsAsked } from "./runtime/dom/arrivals.js";
import { observeQueuedWork } from "./runtime/shared/queued-work.js";
import { applicationLayer } from "./runtime/application.js";
import { AnchorTravel } from "./runtime/records/app-services.js";
import { documentRead, StateFeed } from "./runtime/host/state-feed.js";
import { renderReadiness } from "./runtime/state/semantic-state.js";
import { AtomRegistry, Context, Effect, Layer } from "/vendor/effect-ui.js";
import { withDevToolsFrame } from "./runtime/readings/effect-root.js";
import { captureInitialDocument } from "./runtime/features/version.js";
import "./runtime/panel/page-about.js";
import { AgeElement } from "./runtime/age.js";
import { defineIcon } from "./runtime/panel/icon.js";
import { nativeLayers } from "./runtime/dom/layer-stack.js";
import { retainUserIntent, restrictUserIntent } from "./runtime/dom/user-intent.js";
import { installMoveSelection } from "./runtime/dom/dom-move.js";
import { holdSelection } from "./runtime/dom/native-selection.js";

// Leaf's selection writer keeps a page selection across `setChildLists`'s moves
// (dom/dom-move.js), installed before the boot draws anything.
installMoveSelection(holdSelection);

// The sample host binds to this child's owners, rather than importing another window's
// runtime. This capability is ready before the child presents.
const answerThreadCommand = Effect.gen(function* () {
  const { floatingPanel } = yield* Application;
  const { openPageThread } = yield* AnchorTravel;
  let viewOperation: AbortController | undefined;
  onSampleNotice("cancel-view", () => viewOperation?.abort());
  registerSampleCommand("thread", async ({ id, surface }) => {
    viewOperation?.abort();
    viewOperation = new AbortController();
    const { signal } = viewOperation;
    const retained = retainUserIntent({ available: () => !signal.aborted });
    // A host view never takes focus, but newer child input still supersedes it.
    const intent = restrictUserIntent(retained, retained);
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
        await openPageThread(id, {
          focus: false,
          travel: false,
          intent,
          reader: "card",
        }),
      );
    });
  });
});

// The boot runs as one scoped Effect launched once at the edge, since a compiled module
// awaits nothing at its top level (`js-top-level-await` in `server/source/js-lint.ts`
// says why). Its failure closes the scope before reporting the incomplete startup
// through `ServerClient`'s scope-independent error runner (transport/server-client.js,
// `runPageError`), wherever boot stopped.
if (!document.documentElement.hasAttribute("data-lf-outdated")) {
  let serverClient: ServerClientService | undefined;
  const startDocument = Effect.gen(function* () {
    const coreContext = yield* buildDocumentBaseLayer(document, coreServicesLayer);
    const config = Context.get(coreContext, DocumentConfig);
    initializeServedDocument(config);
    serverClient = Context.get(coreContext, ServerClient);

    const initialDocument = captureInitialDocument();
    // Start loading the overlay alongside `/registry.json` so neither blocks the other.
    // Ignore a discarded rejection if `prepareDocument` exits early or fails.
    const overlayImport =
      config.annotationMode === "overlay"
        ? import("./runtime/annotations/annotation-overlay/index.js")
        : null;
    overlayImport?.catch(() => {});
    // Keep the scope open if the registry names another layer: `sameLayer`
    // starts `ServerClient`'s source probe to decide and run `location.reload()`.
    if (
      !(yield* prepareDocument(initialDocument).pipe(
        Effect.provideContext(coreContext),
      ))
    )
      return;
    // Start preloading widget modules as soon as `$modules` is adopted, without
    // waiting for the overlay import to settle.
    warmWidgetModules(initialDocument.fragment);

    // A published shell may bundle the entry without publishing its source modules beside
    // it. Keep the synchronous validation seam on Leaf's own bootstrap element so render
    // checks can inspect either distribution without turning it into a package API. These
    // scene readings answer different questions: which readiness fact the page has yet to state
    // (`pageReadiness`), how many arrivals it has yet to land (`arrivalsOutstanding`),
    // whether its counted queue or complete finite preparation has
    // settled (`renderingState`), which elements' paints it still owes (`paintsAsked`),
    // which presentation regions it has yet to present (`renderReadiness`),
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
      validationEntry.lfRenderReadiness = renderReadiness;
      validationEntry.lfObserveQueuedWork = observeQueuedWork;
      validationEntry.lfObserveWidgetPreparations = observePreparations;
      validationEntry.lfNativeLayers = nativeLayers;
    }

    // A press made while the page arrives owns the page, so the arrival's release of
    // initial focus runs under the intent held from here, not one taken after its waits.
    const bootIntent = retainUserIntent({ since: 0 });

    // This declaration belongs to the executable document lifetime. The revision capture
    // includes it in executable identity, so selecting another presentation retires this
    // module graph through the ordinary document replacement and draft carry owners.
    const annotationRenderer = overlayImport
      ? yield* Effect.promise(() => overlayImport)
      : null;
    if (validationEntry && annotationRenderer) {
      validationEntry.lfFloatingSelections = annotationRenderer.floatingSelections;
      validationEntry.lfAnchorBox = annotationRenderer.anchorBox;
    }

    // Opt-in developer preview (`leaf-dev preview --devtools`): dynamically load and
    // acquire the preview-served `@effect/ui-devtools` layer in the document scope before
    // publishing the complete document root Layer once. Shipped pages emit no
    // `effect-ui-devtools` meta tag and carry no DevTools library.
    const devToolsMeta = document.querySelector<HTMLMetaElement>(
      'meta[name="effect-ui-devtools"]',
    );
    const envContext = devToolsMeta
      ? yield* acquireEnvironment(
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
            serverClient!.reportPageError(error, "Effect UI DevTools failed to start"),
        ).pipe(Effect.provideContext(coreContext))
      : (Context.empty() as Context.Context<never>);

    const baseAndEnv = Context.merge(coreContext, envContext);
    const rootLayer = Layer.mergeAll(
      applicationLayer({ initialDocument, annotationRenderer }),
      AgeElement,
    ).pipe(Layer.provideMerge(Layer.succeedContext(baseAndEnv)));

    yield* Effect.promise(loadSheets);
    document.adoptedStyleSheets = [
      ...document.adoptedStyleSheets,
      ...(config.offlineInteractive
        ? []
        : [chromeSheet, ...(annotationRenderer ? [annotationSheet] : [])]),
      marksSheet,
    ];

    // Publish the initial page before `mountDocument` hydrates `<body>` (boot is the
    // first `walkSource`, so `freshKey()` yields the exact `~1..~n` keys SSR emitted).
    Context.get(coreContext, AtomRegistry.AtomRegistry).set(
      pageSourceAtom,
      buildPageSource(initialDocument.fragment),
    );
    // A live sample's root draws what its host offered with the port, so it mounts once
    // the host has (bootstrap.js).
    const start = {
      authored: deliveredRoot,
      connection: yield* Effect.promise(async () => window.lfSampleConnection),
    };
    if (!config.offlineInteractive) defineIcon();
    else document.adoptedStyleSheets = [...document.adoptedStyleSheets, chromeSheet];
    // One root on `<body>` draws the page and, after it, the chrome (document-root.js),
    // within the scope that holds what the application's owners hear, once the state
    // feed has applied the page's first answer, and then starts the page over what it
    // drew (runtime/page-startup.js).
    yield* mountDocument(
      rootLayer,
      start,
      Effect.gen(function* () {
        if (inSample) yield* answerThreadCommand;
        const feed = yield* StateFeed;
        const answer = yield* documentRead;
        yield* feed.startFeed(answer);
      }),
      pageStartup({ scripts: initialDocument.scripts, bootIntent }),
    );
  });

  Effect.runFork(
    startDocument.pipe(
      Effect.andThen(Effect.never),
      Effect.scoped,
      reporting((error) => reportStartupFailure(error, serverClient)),
    ),
  );
}
