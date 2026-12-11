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
};

// One shared sync microtask Scheduler + AtomRegistry (plus root-provided or test-supplied
// Layers) context per document for unported imperative callers (`getService`) and
// standalone `mountChrome` roots.
const documentEntries = new WeakMap<Document, DocumentEntry>();

const isEntryOpen = (entry: DocumentEntry | null | undefined): entry is DocumentEntry =>
  Boolean(entry && entry.scope.state._tag !== "Closed");

const baseDocumentLayer = (doc: Document) =>
  Layer.mergeAll(syncScheduler, documentRuntimeFor(doc).layer);

/** Build `layer` against `doc`'s shared scheduler and registry inside `scope`
 *  without publishing into `documentEntries` (used to acquire an optional mounting
 *  environment before committing the root entry once). */
export function buildDocumentBaseLayer<A, E = never>(
  doc: Document,
  layer: Layer.Layer<A, E, AtomRegistry.AtomRegistry>,
  scope: Scope.Closeable,
  memoMap: Layer.MemoMap,
): Context.Context<AtomRegistry.AtomRegistry | Scheduler.Scheduler | A> {
  return Effect.runSync(
    Layer.buildWithMemoMap(
      layer.pipe(Layer.provideMerge(baseDocumentLayer(doc))),
      memoMap,
      scope,
    ),
  ) as Context.Context<AtomRegistry.AtomRegistry | Scheduler.Scheduler | A>;
}

const createEntry = (
  doc: Document,
  scope: Scope.Closeable,
  context: DocumentContext,
  memoMap: Layer.MemoMap,
): DocumentEntry => {
  const entry: DocumentEntry = { scope, memoMap, context };
  documentEntries.set(doc, entry);
  Effect.runSync(
    Scope.addFinalizer(
      scope,
      Effect.sync(() => {
        if (documentEntries.get(doc) === entry) documentEntries.delete(doc);
      }),
    ),
  );
  return entry;
};

const documentEntryFor = (doc: Document): DocumentEntry => {
  const existing = documentEntries.get(doc);
  if (isEntryOpen(existing)) return existing;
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
  return isEntryOpen(entry) ? entry : null;
};

/** Open or extend `doc`'s single composition-root Scope with `layer` before mounting.
 *  Reuses `scope` when supplied or when `doc` already holds that open entry Scope. */
export function openDocumentLayer<A, R = never>(
  doc: Document,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry | R>,
  scope?: Scope.Closeable,
  memoMap?: Layer.MemoMap,
): {
  readonly entry: DocumentEntry;
  readonly scope: Scope.Closeable;
  readonly context: Context.Context<
    AtomRegistry.AtomRegistry | Scheduler.Scheduler | A
  >;
} {
  const active = documentEntries.get(doc);
  const owned =
    isEntryOpen(active) && (!scope || active.scope === scope) ? active : null;
  const targetScope = owned?.scope ?? scope ?? Scope.makeUnsafe();
  if (targetScope.state._tag === "Closed")
    throw new Error("Cannot open document layer on a closed scope");
  const targetMemo = owned?.memoMap ?? memoMap ?? Layer.makeMemoMapUnsafe();
  const base = owned ? Layer.succeedContext(owned.context) : baseDocumentLayer(doc);
  const built = Effect.runSync(
    Layer.buildWithMemoMap(
      layer.pipe(
        Layer.provideMerge(base as Layer.Layer<AtomRegistry.AtomRegistry | R>),
      ),
      targetMemo,
      targetScope,
    ),
  );
  const next = built as Context.Context<
    AtomRegistry.AtomRegistry | Scheduler.Scheduler | A
  >;
  if (owned) {
    owned.context = next;
    return { entry: owned, scope: owned.scope, context: next };
  }
  const entry = createEntry(doc, targetScope, next, targetMemo);
  return { entry, scope: entry.scope, context: next };
}

/** Run `effect` inside a fiber owned by `scope`, returning its `Exit` so closing the
 *  scope interrupts any pending work instead of running continuations against it. */
export function runScopedExit<A, E = never>(
  scope: Scope.Scope,
  effect: Effect.Effect<A, E>,
): Promise<Exit.Exit<A, E>> {
  const fiber = Effect.runSync(Effect.forkIn(effect, scope));
  return new Promise((resolve) => fiber.addObserver(resolve));
}

/** Synchronously run `effect` inside a fiber owned by `entry.scope`, returning its
 *  `Exit` or `undefined` if `entry` is absent or closing. */
export function runInDocumentEntry<A, E = never>(
  entry: DocumentEntry | null | undefined,
  effect: Effect.Effect<A, E>,
): Exit.Exit<A, E> | undefined {
  if (!entry) return undefined;
  return Effect.runSync(
    Effect.forkIn(effect, entry.scope, { startImmediately: true }),
  ).pollUnsafe();
}

/** Build a lazily loaded Layer under a captured `DocumentEntry` without creating an
 *  orphan scope or touching a later root if the captured entry closed or is closing. */
export function buildInDocumentEntry<A, R = never>(
  entry: DocumentEntry | null | undefined,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry | R>,
): Context.Context<A> | null {
  if (!entry) return null;
  const exit = runInDocumentEntry(
    entry,
    Layer.buildWithMemoMap(layer, entry.memoMap, entry.scope).pipe(
      Effect.provide(entry.context as Context.Context<AtomRegistry.AtomRegistry | R>),
    ),
  );
  return exit && Exit.isSuccess(exit) ? exit.value : null;
}

/** Merge a Layer into `doc`'s shared context for tests and inspection harnesses. */
export function provideDocumentLayer<A, R = never>(
  doc: Document,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry | R>,
): () => void {
  const existing = documentEntries.get(doc);
  const base = isEntryOpen(existing)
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
  const entry: DocumentEntry = { scope, memoMap, context: next };
  documentEntries.set(doc, entry);
  return () => {
    Effect.runFork(Scope.close(scope, Exit.void));
    if (documentEntries.get(doc) === entry) {
      if (isEntryOpen(existing)) documentEntries.set(doc, existing);
      else documentEntries.delete(doc);
    }
  };
}

export const getService = <I, S>(
  service: Context.Key<I, S>,
  doc: Document = document,
): S => Context.getUnsafe(documentContextFor(doc), service);
