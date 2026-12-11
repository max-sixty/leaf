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
)                => {
  const entry                = { scope, context, closed: false };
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
  const context = Effect.runSync(
    Layer.buildWithScope(baseDocumentLayer(doc), scope),
  )                   ;
  return createEntry(doc, scope, context);
};

export function documentContextFor           (
  doc          ,
)                                                                       {
  return documentEntryFor(doc).context

   ;
}

export const documentScopeFor = (doc          )              =>
  documentEntryFor(doc).scope;

/** Open or extend `doc`'s single composition-root Scope with `layer` before mounting.
 *  Reuses `scope` when supplied or when `doc` already holds that open entry Scope. */
export function openDocumentLayer              (
  doc          ,
  layer                                                      ,
  scope                  ,
)                                                                            {
  const active = documentEntries.get(doc);
  const owned =
    active && !active.closed && (!scope || active.scope === scope) ? active : null;
  const targetScope = owned?.scope ?? scope ?? Scope.makeUnsafe();
  const base = owned ? Layer.succeedContext(owned.context) : baseDocumentLayer(doc);
  const next = Effect.runSync(
    Layer.buildWithScope(
      layer.pipe(
        Layer.provideMerge(base                                              ),
      ),
      targetScope,
    ),
  )                   ;
  if (owned) {
    owned.context = next;
    return { scope: owned.scope, context: next                                  };
  }
  const entry = createEntry(doc, targetScope, next);
  return { scope: entry.scope, context: next                                  };
}

/** Build a lazily loaded Layer under `doc`'s active root Scope without modifying the
 *  document's shared context map (`getService`). Returns `null` once the root has closed. */
export function buildInDocumentScope              (
  doc          ,
  layer                                                      ,
)                            {
  const entry = documentEntries.get(doc);
  if (entry?.closed) return null;
  const active = entry ?? documentEntryFor(doc);
  return Effect.runSync(
    Layer.buildWithScope(
      layer.pipe(
        Layer.provide(
          Layer.succeedContext(
            active.context                                                  ,
          ),
        ),
      ),
      active.scope,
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
  const next = Effect.runSync(
    Layer.buildWithScope(
      layer.pipe(
        Layer.provideMerge(base                                              ),
      ),
      scope,
    ),
  )                   ;
  const entry                = { scope, context: next, closed: false };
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
