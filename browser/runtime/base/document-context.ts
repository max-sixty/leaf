/* Per-document write-once synchronous boundary for genuine sync DOM and JS-boundary
   capabilities (`PageWalk`, `Views`, sync `EditorSessions` ops, `/runtime/leaf.js`
   public helpers, root-owned lazy `SampleRuntime` acquisition, and
   `/runtime/check-api.js` diagnostics).

   `openDocumentLayer` binds this boundary once when the document's composition-root
   Scope opens, refuses to overwrite an already-open root, and clears it with an
   identity check when that Scope closes. */
import { AtomRegistry, type Context, Effect, Layer, Scope } from "/vendor/effect-ui.js";
import { documentRuntimeFor } from "./effect-runtime.js";
import type { SampleRuntimeService } from "./sample-protocol.js";
import type { Views } from "./views.js";

/** Synchronous `EditorSessions` mutations reached from imperative reply controls. */
type SyncEditorSessions = Readonly<{
  engage: (key: string) => void;
  end: (key: string) => void;
  cancelDictation: (key: string) => void;
}>;

/** Closed per-document synchronous capability surface bound once when the root opens.
 *  Higher-layer owners (`readings/passages.ts`, `document-root.ts`) augment their typed
 *  fields here so `base/` remains at the bottom of `runtimeLayers`. */
export interface DocumentBoundary {
  readonly scope: Scope.Scope;
  readonly views?: Context.Service.Shape<typeof Views>;
  readonly editorSessions?: SyncEditorSessions;
  readonly replaceEntry?: (
    url?: string | URL | null | undefined,
    state?: unknown,
  ) => void;
  readonly flushLayout?: () => void;
  readonly reportPageError?: (error: unknown, context?: string) => void;
  readonly sampleRuntime?: Effect.Effect<SampleRuntimeService>;
}

const documentBoundaries = new WeakMap<Document, DocumentBoundary>();

const isBoundaryOpen = (
  boundary: DocumentBoundary | null | undefined,
): boundary is DocumentBoundary =>
  Boolean(boundary && boundary.scope.state._tag !== "Closed");

/** Build `layer` against `doc`'s shared scheduler and registry inside the active Scope
 *  without publishing into `documentBoundaries` (used to acquire an optional mounting
 *  environment before committing the root boundary once). */
export const buildDocumentBaseLayer = <A, E = never, R = never>(
  doc: Document,
  layer: Layer.Layer<A, E, AtomRegistry.AtomRegistry | R>,
): Effect.Effect<Context.Context<AtomRegistry.AtomRegistry | A>, E, Scope.Scope> =>
  Layer.build(
    layer.pipe(
      Layer.provideMerge(
        documentRuntimeFor(doc).layer as Layer.Layer<AtomRegistry.AtomRegistry | R>,
      ),
    ),
  ) as Effect.Effect<Context.Context<AtomRegistry.AtomRegistry | A>, E, Scope.Scope>;

/** Snapshot `doc`'s currently open root boundary before crossing an async boundary. */
export const captureDocumentBoundary = (doc: Document): DocumentBoundary | null => {
  const boundary = documentBoundaries.get(doc);
  return isBoundaryOpen(boundary) ? boundary : null;
};

/** Read one bound synchronous capability from `doc`'s active root boundary. */
export function documentCapability<K extends keyof DocumentBoundary>(
  key: K,
  doc: Document = document,
): NonNullable<DocumentBoundary[K]> {
  const boundary = captureDocumentBoundary(doc);
  const capability = boundary?.[key];
  if (capability === undefined)
    throw new Error(`Document boundary is missing ${String(key)}`);
  return capability as NonNullable<DocumentBoundary[K]>;
}

/** Open `doc`'s single composition-root Scope with `layer`, binding its synchronous
 *  document boundary once before mounting. `layer` may need only the document's registry
 *  and `R`, which its caller names as what the tree the root draws provides and no Layer
 *  builds, so whatever else it needs is a type error here. */
export const openDocumentLayer = <A, R = never>(
  doc: Document,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry | R>,
  bind: (
    context: Context.Context<AtomRegistry.AtomRegistry | A>,
    scope: Scope.Scope,
    doc: Document,
  ) => Effect.Effect<DocumentBoundary>,
): Effect.Effect<Context.Context<AtomRegistry.AtomRegistry | A>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const context = yield* buildDocumentBaseLayer(doc, layer);
    if (isBoundaryOpen(documentBoundaries.get(doc)))
      throw new Error("Document boundary is already open");
    const boundary = yield* bind(context, scope, doc);
    documentBoundaries.set(doc, boundary);
    yield* Scope.addFinalizer(
      scope,
      Effect.sync(() => {
        if (documentBoundaries.get(doc) === boundary) documentBoundaries.delete(doc);
      }),
    );
    return context;
  });
