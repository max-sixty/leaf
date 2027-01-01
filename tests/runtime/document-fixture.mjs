/* Explicit write-once document fixtures bound to a dedicated Scope. Kept separate from
   `open-layer.mjs` so tests that only need `openLayer` before adding `<link rel="canonical">`
   do not import `document-root.js` (and `state/context.js`) prematurely. */
import { Context, Effect, Exit, Scope } from "/vendor/effect-ui.js";
import { openDocumentLayer } from "/runtime/base/document-context.js";
import { bindDocumentBoundary } from "/runtime/document-root.js";

/** Build `layer` as `doc`'s single write-once document boundary in a Scope of its own;
 *  `get` reads a service of it, and `close` tears down the Scope and clears the boundary.
 * @param {any} layer @param {Document} [doc] */
export function openDocumentFixture(layer, doc = document) {
  const scope = Scope.makeUnsafe();
  const context = Effect.runSync(
    openDocumentLayer(doc, layer, bindDocumentBoundary).pipe(Scope.provide(scope)),
  );
  return {
    context,
    scope,
    get: (service) => Context.get(context, service),
    close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
}
