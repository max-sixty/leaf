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

// One shared sync microtask Scheduler + AtomRegistry (plus root-provided or test-supplied
// Layers) context per document for unported imperative callers (`getService`) and
// standalone `mountChrome` roots.
const documentContexts = new WeakMap<Document, DocumentContext>();

const baseDocumentLayer = (doc: Document) =>
  Layer.mergeAll(syncScheduler, documentRuntimeFor(doc).layer);

export function documentContextFor<S = never>(
  doc: Document,
): Context.Context<AtomRegistry.AtomRegistry | Scheduler.Scheduler | S> {
  let context = documentContexts.get(doc);
  if (!context) {
    context = Effect.runSync(
      Layer.buildWithScope(baseDocumentLayer(doc), Scope.makeUnsafe()),
    ) as DocumentContext;
    documentContexts.set(doc, context);
  }
  return context as Context.Context<
    AtomRegistry.AtomRegistry | Scheduler.Scheduler | S
  >;
}

/** Expose the services built inside a mounted Effect root (`Component.provide(rootLayer)`)
 *  to `getService` and standalone `mountChrome` roots on `doc` for the lifetime of the root. */
export const bindDocumentContext = (doc: Document) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const context = (yield* Effect.context<never>()) as DocumentContext;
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
export function provideDocumentLayer<A, R = never>(
  doc: Document,
  layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry | R>,
): () => void {
  const existing = documentContexts.get(doc);
  const base = existing ? Layer.succeedContext(existing) : baseDocumentLayer(doc);
  const scope = Scope.makeUnsafe();
  const next = Effect.runSync(
    Layer.buildWithScope(
      layer.pipe(
        Layer.provideMerge(base as Layer.Layer<AtomRegistry.AtomRegistry | R>),
      ),
      scope,
    ),
  ) as DocumentContext;
  documentContexts.set(doc, next);
  return () => {
    if (documentContexts.get(doc) === next) {
      if (existing) documentContexts.set(doc, existing);
      else documentContexts.delete(doc);
    }
    Effect.runFork(Scope.close(scope, Exit.void));
  };
}

export const getService = <I, S>(
  service: Context.Key<I, S>,
  doc: Document = document,
): S => Context.getUnsafe(documentContextFor(doc), service);
