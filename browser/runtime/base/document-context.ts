/* Per-document Effect Context storage and the ONE temporary imperative bridge
   (`getService`) for unported callers until every surface runs inside `LeafDocument`. */
import {
  AtomRegistry,
  Context,
  Effect,
  Exit,
  Layer,
  Scheduler,
  Scope,
} from "/vendor/effect-ui.js";
import { documentRuntimeFor, syncScheduler } from "./effect-runtime.js";

type DocumentContext = Context.Context<AtomRegistry.AtomRegistry | Scheduler.Scheduler>;
export type DocumentEntry = {
  readonly scope: Scope.Closeable;
  readonly memoMap: Layer.MemoMap;
  context: DocumentContext;
  closed: boolean;
};

// One shared sync microtask Scheduler + AtomRegistry (plus root-provided or test-supplied
// Layers) context per document for unported imperative callers (`getService`) and
// standalone `mountChrome` roots.
const documentEntries = new WeakMap<Document, DocumentEntry>();

const baseDocumentLayer = (doc: Document) =>
  Layer.mergeAll(syncScheduler, documentRuntimeFor(doc).layer);

const createEntry = (
  doc: Document,
  scope: Scope.Closeable,
  context: DocumentContext,
  memoMap = Layer.makeMemoMapUnsafe(),
): DocumentEntry => {
  const entry: DocumentEntry = { scope, memoMap, context, closed: false };
  documentEntries.set(doc, entry);
  Effect.runSync(
    Scope.addFinalizer(
      scope,
      Effect.sync(() => {
        entry.closed = true;
        if (documentEntries.get(doc) === entry) documentEntries.delete(doc);
      }),
    ),
  );
  return entry;
};

const documentEntryFor = (doc: Document): DocumentEntry => {
  const existing = documentEntries.get(doc);
  if (existing && !existing.closed) return existing;
  const scope = Scope.makeUnsafe();
  const memoMap = Layer.makeMemoMapUnsafe();
  const context = Effect.runSync(
    Layer.buildWithMemoMap(baseDocumentLayer(doc), memoMap, scope),
  ) as DocumentContext;
  return createEntry(doc, scope, context, memoMap);
};

export function documentContextFor<S = never>(
  doc: Document,
): Context.Context<AtomRegistry.AtomRegistry | Scheduler.Scheduler | S> {
  return documentEntryFor(doc).context as Context.Context<
    AtomRegistry.AtomRegistry | Scheduler.Scheduler | S
  >;
}

/** Snapshot `doc`'s currently open root entry before crossing an async boundary. */
export const captureDocumentEntry = (doc: Document): DocumentEntry | null => {
  const entry = documentEntries.get(doc);
  return entry && !entry.closed ? entry : null;
};

/** Open or extend `doc`'s single composition-root Scope with `layer` before mounting.
 *  Reuses `scope` when supplied or when `doc` already holds that open entry Scope. */
export function openDocumentLayer<A, R = never>(
  doc: Document,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry | R>,
  scope?: Scope.Closeable,
): {
  readonly entry: DocumentEntry;
  readonly scope: Scope.Closeable;
  readonly context: Context.Context<A>;
} {
  const active = documentEntries.get(doc);
  const owned =
    active && !active.closed && (!scope || active.scope === scope) ? active : null;
  const targetScope = owned?.scope ?? scope ?? Scope.makeUnsafe();
  const memoMap = owned?.memoMap ?? Layer.makeMemoMapUnsafe();
  const base = owned ? Layer.succeedContext(owned.context) : baseDocumentLayer(doc);
  const built = Effect.runSync(
    Layer.buildWithMemoMap(
      layer.pipe(
        Layer.provideMerge(base as Layer.Layer<AtomRegistry.AtomRegistry | R>),
      ),
      memoMap,
      targetScope,
    ),
  );
  const next = built as DocumentContext;
  if (owned) {
    owned.context = next;
    return { entry: owned, scope: owned.scope, context: built };
  }
  const entry = createEntry(doc, targetScope, next, memoMap);
  return { entry, scope: entry.scope, context: built };
}

/** Build and memoize a lazily loaded Layer under a captured `DocumentEntry` without
 *  creating an orphan scope or touching a later root if the captured entry closed. */
export function buildInDocumentEntry<A, R = never>(
  entry: DocumentEntry | null | undefined,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry | R>,
): Context.Context<A> | null {
  if (!entry || entry.closed) return null;
  return Effect.runSync(
    Layer.buildWithMemoMap(layer, entry.memoMap, entry.scope).pipe(
      Effect.provide(entry.context as Context.Context<AtomRegistry.AtomRegistry | R>),
    ),
  );
}

/** Merge a Layer into `doc`'s shared context for tests and inspection harnesses. */
export function provideDocumentLayer<A, R = never>(
  doc: Document,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry | R>,
): () => void {
  const existing = documentEntries.get(doc);
  const base =
    existing && !existing.closed
      ? Layer.succeedContext(existing.context)
      : baseDocumentLayer(doc);
  const scope = Scope.makeUnsafe();
  const memoMap = Layer.makeMemoMapUnsafe();
  const next = Effect.runSync(
    Layer.buildWithMemoMap(
      layer.pipe(
        Layer.provideMerge(base as Layer.Layer<AtomRegistry.AtomRegistry | R>),
      ),
      memoMap,
      scope,
    ),
  ) as DocumentContext;
  const entry: DocumentEntry = { scope, memoMap, context: next, closed: false };
  documentEntries.set(doc, entry);
  return () => {
    entry.closed = true;
    if (documentEntries.get(doc) === entry) {
      if (existing && !existing.closed) documentEntries.set(doc, existing);
      else documentEntries.delete(doc);
    }
    Effect.runFork(Scope.close(scope, Exit.void));
  };
}

export const getService = <I, S>(
  service: Context.Key<I, S>,
  doc: Document = document,
): S => Context.getUnsafe(documentContextFor(doc), service);
