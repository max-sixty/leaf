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
type DocumentEntry = {
  readonly scope: Scope.Closeable;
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
): DocumentEntry => {
  const entry: DocumentEntry = { scope, context, closed: false };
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
  const context = Effect.runSync(
    Layer.buildWithScope(baseDocumentLayer(doc), scope),
  ) as DocumentContext;
  return createEntry(doc, scope, context);
};

export function documentContextFor<S = never>(
  doc: Document,
): Context.Context<AtomRegistry.AtomRegistry | Scheduler.Scheduler | S> {
  return documentEntryFor(doc).context as Context.Context<
    AtomRegistry.AtomRegistry | Scheduler.Scheduler | S
  >;
}

export const documentScopeFor = (doc: Document): Scope.Scope =>
  documentEntryFor(doc).scope;

/** Open or extend `doc`'s single composition-root Scope with `layer` before mounting.
 *  Reuses `scope` when supplied or when `doc` already holds that open entry Scope. */
export function openDocumentLayer<A, R = never>(
  doc: Document,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry | R>,
  scope?: Scope.Closeable,
): { readonly scope: Scope.Closeable; readonly context: Context.Context<A> } {
  const active = documentEntries.get(doc);
  const owned =
    active && !active.closed && (!scope || active.scope === scope) ? active : null;
  const targetScope = owned?.scope ?? scope ?? Scope.makeUnsafe();
  const base = owned ? Layer.succeedContext(owned.context) : baseDocumentLayer(doc);
  const next = Effect.runSync(
    Layer.buildWithScope(
      layer.pipe(
        Layer.provideMerge(base as Layer.Layer<AtomRegistry.AtomRegistry | R>),
      ),
      targetScope,
    ),
  ) as DocumentContext;
  if (owned) {
    owned.context = next;
    return { scope: owned.scope, context: next as unknown as Context.Context<A> };
  }
  const entry = createEntry(doc, targetScope, next);
  return { scope: entry.scope, context: next as unknown as Context.Context<A> };
}

/** Build a lazily loaded Layer under `doc`'s active root Scope without modifying the
 *  document's shared context map (`getService`). Returns `null` once the root has closed. */
export function buildInDocumentScope<A, R = never>(
  doc: Document,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry | R>,
): Context.Context<A> | null {
  const entry = documentEntries.get(doc);
  if (entry?.closed) return null;
  const active = entry ?? documentEntryFor(doc);
  return Effect.runSync(
    Layer.buildWithScope(
      layer.pipe(
        Layer.provide(
          Layer.succeedContext(
            active.context as Context.Context<AtomRegistry.AtomRegistry | R>,
          ),
        ),
      ),
      active.scope,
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
  const next = Effect.runSync(
    Layer.buildWithScope(
      layer.pipe(
        Layer.provideMerge(base as Layer.Layer<AtomRegistry.AtomRegistry | R>),
      ),
      scope,
    ),
  ) as DocumentContext;
  const entry: DocumentEntry = { scope, context: next, closed: false };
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
