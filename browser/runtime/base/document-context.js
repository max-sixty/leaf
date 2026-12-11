/* Compiled from document-context.ts by build/typescript.mjs; edit that file. */ /* Per-document Effect Context storage and the ONE temporary imperative bridge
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









// One shared sync microtask Scheduler + AtomRegistry (plus root-provided or test-supplied
// Layers) context per document for unported imperative callers (`getService`) and
// standalone `mountChrome` roots.
const documentEntries = new WeakMap                         ();

const baseDocumentLayer = (doc          ) =>
  Layer.mergeAll(syncScheduler, documentRuntimeFor(doc).layer);

const createEntry = (
  doc          ,
  scope                 ,
  context                 ,
  memoMap = Layer.makeMemoMapUnsafe(),
)                => {
  const entry                = { scope, memoMap, context, closed: false };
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

const documentEntryFor = (doc          )                => {
  const existing = documentEntries.get(doc);
  if (existing && !existing.closed) return existing;
  const scope = Scope.makeUnsafe();
  const memoMap = Layer.makeMemoMapUnsafe();
  const context = Effect.runSync(
    Layer.buildWithMemoMap(baseDocumentLayer(doc), memoMap, scope),
  )                   ;
  return createEntry(doc, scope, context, memoMap);
};

export function documentContextFor           (
  doc          ,
)                                                                       {
  return documentEntryFor(doc).context

   ;
}

/** Snapshot `doc`'s currently open root entry before crossing an async boundary. */
export const captureDocumentEntry = (doc          )                       => {
  const entry = documentEntries.get(doc);
  return entry && !entry.closed ? entry : null;
};

/** Open or extend `doc`'s single composition-root Scope with `layer` before mounting.
 *  Reuses `scope` when supplied or when `doc` already holds that open entry Scope. */
export function openDocumentLayer              (
  doc          ,
  layer                                                      ,
  scope                  ,
)



  {
  const active = documentEntries.get(doc);
  const owned =
    active && !active.closed && (!scope || active.scope === scope) ? active : null;
  const targetScope = owned?.scope ?? scope ?? Scope.makeUnsafe();
  const memoMap = owned?.memoMap ?? Layer.makeMemoMapUnsafe();
  const base = owned ? Layer.succeedContext(owned.context) : baseDocumentLayer(doc);
  const built = Effect.runSync(
    Layer.buildWithMemoMap(
      layer.pipe(
        Layer.provideMerge(base                                              ),
      ),
      memoMap,
      targetScope,
    ),
  );
  const next = built                   ;
  if (owned) {
    owned.context = next;
    return { entry: owned, scope: owned.scope, context: built };
  }
  const entry = createEntry(doc, targetScope, next, memoMap);
  return { entry, scope: entry.scope, context: built };
}

/** Build and memoize a lazily loaded Layer under a captured `DocumentEntry` without
 *  creating an orphan scope or touching a later root if the captured entry closed. */
export function buildInDocumentEntry              (
  entry                                  ,
  layer                                                      ,
)                            {
  if (!entry || entry.closed) return null;
  return Effect.runSync(
    Layer.buildWithMemoMap(layer, entry.memoMap, entry.scope).pipe(
      Effect.provide(entry.context                                                  ),
    ),
  );
}

/** Merge a Layer into `doc`'s shared context for tests and inspection harnesses. */
export function provideDocumentLayer              (
  doc          ,
  layer                                                      ,
)             {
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
        Layer.provideMerge(base                                              ),
      ),
      memoMap,
      scope,
    ),
  )                   ;
  const entry                = { scope, memoMap, context: next, closed: false };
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

export const getService =       (
  service                   ,
  doc           = document,
)    => Context.getUnsafe(documentContextFor(doc), service);
