/* Compiled from document-context.ts by build/typescript.mjs; edit that file. */ /* Per-document Effect Context storage and the ONE temporary imperative bridge
   (`getService`) for unported callers until every surface runs inside `LeafDocument`. */
import {
  AtomRegistry,
  Context,
  Effect,
  Exit,
  Layer,
  Scope,
} from "/vendor/effect-ui.js";
import { documentRuntimeFor } from "./effect-runtime.js";










// One shared async Scheduler + AtomRegistry (plus root-provided or test-supplied
// Layers) context per document for background runtime services and unported callers
// (`getService`); Effect UI mounts override `Scheduler` back to `syncScheduler`.
const documentEntries = new WeakMap                         ();

const isEntryOpen = (entry                                  )                         =>
  Boolean(entry && entry.scope.state._tag !== "Closed");

/** Build `layer` against `doc`'s shared scheduler and registry inside `scope`
 *  without publishing into `documentEntries` (used to acquire an optional mounting
 *  environment before committing the root entry once). */
export function buildDocumentBaseLayer                         (
  doc          ,
  layer                                                  ,
  scope                 ,
  memoMap               ,
)                                                 {
  return Effect.runSync(
    Layer.buildWithMemoMap(
      layer.pipe(
        Layer.provideMerge(
          documentRuntimeFor(doc).layer                                              ,
        ),
      ),
      memoMap,
      scope,
    ),
  )                                                  ;
}

const createEntry = (
  doc          ,
  scope                 ,
  context                 ,
  memoMap               ,
)                => {
  const entry                = { scope, memoMap, context };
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

const documentEntryFor = (doc          )                => {
  const existing = documentEntries.get(doc);
  if (isEntryOpen(existing)) return existing;
  const scope = Scope.makeUnsafe();
  const memoMap = Layer.makeMemoMapUnsafe();
  const context = Effect.runSync(
    Layer.buildWithMemoMap(documentRuntimeFor(doc).layer, memoMap, scope),
  )                   ;
  return createEntry(doc, scope, context, memoMap);
};

export function documentContextFor           (
  doc          ,
)                                                 {
  return documentEntryFor(doc).context

   ;
}

/** Snapshot `doc`'s currently open root entry before crossing an async boundary. */
export const captureDocumentEntry = (doc          )                       => {
  const entry = documentEntries.get(doc);
  return isEntryOpen(entry) ? entry : null;
};

/** Open `doc`'s single composition-root Scope with `layer` before mounting. `layer` may
 *  need only the document's registry and `R`, which its caller names as what the tree
 *  the root draws provides and no Layer builds, so whatever else it needs is a type
 *  error here. */
export function openDocumentLayer              (
  doc          ,
  layer                                                      ,
  scope                 ,
  memoMap               ,
)                                                 {
  if (scope.state._tag === "Closed")
    throw new Error("Cannot open document layer on a closed scope");
  const built = buildDocumentBaseLayer(doc, layer, scope, memoMap);
  createEntry(doc, scope, built, memoMap);
  return built;
}

/** Merge a Layer into `doc`'s shared context for tests and inspection harnesses. */
export function provideDocumentLayer              (
  doc          ,
  layer                                                      ,
)             {
  const existing = documentEntries.get(doc);
  const base = isEntryOpen(existing)
    ? Layer.succeedContext(existing.context)
    : documentRuntimeFor(doc).layer;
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
  const entry                = { scope, memoMap, context: next };
  documentEntries.set(doc, entry);
  return () => {
    Effect.runFork(Scope.close(scope, Exit.void));
    if (documentEntries.get(doc) === entry) {
      if (isEntryOpen(existing)) documentEntries.set(doc, existing);
      else documentEntries.delete(doc);
    }
  };
}

export const getService =       (
  service                   ,
  doc           = document,
)    => Context.getUnsafe(documentContextFor(doc), service);
