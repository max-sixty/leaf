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
const documentContexts = new WeakMap                           ();

const baseDocumentLayer = (doc          ) =>
  Layer.mergeAll(syncScheduler, documentRuntimeFor(doc).layer);

export function documentContextFor           (
  doc          ,
)                                                                       {
  let context = documentContexts.get(doc);
  if (!context) {
    context = Effect.runSync(
      Layer.buildWithScope(baseDocumentLayer(doc), Scope.makeUnsafe()),
    )                   ;
    documentContexts.set(doc, context);
  }
  return context

   ;
}

/** Expose the services built inside a mounted Effect root (`Component.provide(rootLayer)`)
 *  to `getService` and standalone `mountChrome` roots on `doc` for the lifetime of the root. */
export const bindDocumentContext = (doc          ) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const context = (yield* Effect.context       ())                   ;
      const previous = documentContexts.get(doc);
      documentContexts.set(doc, context);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (documentContexts.get(doc) === context) {
            if (previous) documentContexts.set(doc, previous);
            else documentContexts.delete(doc);
          }
        }),
      );
    }),
  );

/** Merge a Layer into `doc`'s shared context for tests or dynamically registered services. */
export function provideDocumentLayer              (
  doc          ,
  layer                                                      ,
)             {
  const existing = documentContexts.get(doc);
  const base = existing ? Layer.succeedContext(existing) : baseDocumentLayer(doc);
  const scope = Scope.makeUnsafe();
  const next = Effect.runSync(
    Layer.buildWithScope(
      layer.pipe(
        Layer.provideMerge(base                                              ),
      ),
      scope,
    ),
  )                   ;
  documentContexts.set(doc, next);
  return () => {
    if (documentContexts.get(doc) === next) {
      if (existing) documentContexts.set(doc, existing);
      else documentContexts.delete(doc);
    }
    Effect.runFork(Scope.close(scope, Exit.void));
  };
}

export const getService =       (
  service                   ,
  doc           = document,
)    => Context.getUnsafe(documentContextFor(doc), service);
