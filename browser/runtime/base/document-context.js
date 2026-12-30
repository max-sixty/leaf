/* Compiled from document-context.ts by build/typescript.mjs; edit that file. */ /* Per-document Effect Context storage and the narrow imperative bridge (`getService`)
   for sync JS-boundary entry points (`check-api.js`, `widget-api.js`, `effect-widget.js`,
   `threads.js`) and low-level sync DOM/Atom helpers. */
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
// Layers) context per document for background runtime services and sync boundary
// lookups (`getService`); Effect UI mounts override `Scheduler` back to `syncScheduler`.
const documentEntries = new WeakMap                         ();

const isEntryOpen = (entry                                  )                         =>
  Boolean(entry && entry.scope.state._tag !== "Closed");

/** Build `layer` against `doc`'s shared scheduler and registry inside the active Scope
 *  without publishing into `documentEntries` (used to acquire an optional mounting
 *  environment before committing the root entry once). */
export const buildDocumentBaseLayer =                          (
  doc          ,
  layer                                                  ,
)                                                                                =>
  Layer.build(
    layer.pipe(
      Layer.provideMerge(
        documentRuntimeFor(doc).layer                                              ,
      ),
    ),
  )                                                                                 ;

export function documentContextFor           (
  doc          ,
)                                                 {
  const existing = documentEntries.get(doc);
  return (
    isEntryOpen(existing) ? existing.context : documentRuntimeFor(doc).context
  )                                                  ;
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
export const openDocumentLayer =               (
  doc          ,
  layer                                                      ,
)                                                                                    =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const context = yield* buildDocumentBaseLayer(doc, layer);
    const entry                = { scope, context };
    documentEntries.set(doc, entry);
    yield* Scope.addFinalizer(
      scope,
      Effect.sync(() => {
        if (documentEntries.get(doc) === entry) documentEntries.delete(doc);
      }),
    );
    return context;
  });

/** Merge a Layer into `doc`'s shared context for tests and inspection harnesses. */
export function provideDocumentLayer              (
  doc          ,
  layer                                                      ,
)             {
  const existing = documentEntries.get(doc);
  const scope = Scope.makeUnsafe();
  const next = Effect.runSync(
    Layer.buildWithScope(
      layer.pipe(
        Layer.provideMerge(
          Layer.succeedContext(documentContextFor(doc))

           ,
        ),
      ),
      scope,
    ),
  )                   ;
  const entry                = { scope, context: next };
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
