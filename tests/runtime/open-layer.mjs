/* Services a test builds for itself, apart from the document's shared context. */
import { Context, Effect, Exit, Layer, Scope } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";

/** Build `layer` over `base` in a scope of its own; `get` reads a service of it, and
 *  `close` takes it down.
 * @param {any} layer @param {any} [base] */
export function openLayer(layer, base = documentRuntime.context) {
  const scope = Scope.makeUnsafe();
  const context = Effect.runSync(
    Layer.buildWithScope(
      layer.pipe(Layer.provideMerge(Layer.succeedContext(base))),
      scope,
    ),
  );
  return {
    context,
    get: (service) => Context.get(context, service),
    close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
}
