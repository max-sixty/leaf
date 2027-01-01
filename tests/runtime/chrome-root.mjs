/* A view of the runtime's chrome drawn alone, as the runtime's tests draw one: on a root
   of its own, mounted with `mountRoot` (readings/effect-root.js) under a scope of its
   own, driven by a props atom. The root hosts what the document's root hosts for the views
   it draws (dom/tooltip-keys.js, `TooltipDismissal`), and a view drawn `withKeyboard` hears
   the keys, as the document's root draws the keyboard's listener. A root that fails, or an
   owner's handling of its events that throws, is reported. */
import {
  AtomRegistry,
  Cause,
  Component,
  Context,
  Effect,
  Exit,
  Html,
  Layer,
  Schema,
  Scope,
} from "/vendor/effect-ui.js";
import { documentRuntimeFor } from "/runtime/base/effect-runtime.js";
import { Keys } from "/runtime/dom/keyboard/keyboard.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { TooltipDismissal } from "/runtime/dom/tooltip-keys.js";
import { mountRoot } from "/runtime/readings/effect-root.js";

/** Runs `then` once the draw a `setProps` or `send` just started has committed: Effect UI
 *  flushes a draw on a microtask, as `BrowserHost.mount` documents.
 * @template T @param {() => T | PromiseLike<T>} then @returns {Promise<T>} */
export const afterDraw = (then) => Promise.resolve().then(then);

/** `view`, a component drawn with no props, beside the keyboard's listener, as the
 *  document's root draws it (dom/keyboard/keyboard.js, `Keys`): the keys the view reports
 *  run on a key pressed while it stands.
 * @param {any} view */
export const withKeyboard = (view) =>
  Html.component({
    name: "WithKeys",
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => contents(h, [Keys(h, { key: "keys" }), view(h, { key: "view" })]),
  });

/** Merge an optional Effect `layer` over explicit `base` context in `scope`.
 * @param {any} base @param {any} layer @param {Scope.Scope} scope */
export const contextWithLayer = (base, layer, scope) =>
  layer
    ? Effect.runSync(
        Layer.buildWithScope(
          layer.pipe(Layer.provideMerge(Layer.succeedContext(base))),
          scope,
        ),
      )
    : base;

let chromeMounts = 0;

/** Mounts `component` into `container`, an empty node the test owns, driven by `props`
 *  (an `Atom.Atom`): it draws at once from the atom's current value and exposes `send`,
 *  `committed`, the promise of its latest draw, which a draw started before the last one
 *  committed chains onto, and `close`. Its root takes services from explicit `context`
 *  (defaulting to the document's base runtime), merged with optional `layer` for the
 *  mount's scope.
 * @param {any} component @param {Element} container @param {any} props
 * @param {{ onFailure?: () => void, onEmit?: (event: any) => void, layer?: any, context?: any }} [options] */
export function mountChrome(
  component,
  container,
  props,
  { onFailure, onEmit, layer, context: base } = {},
) {
  const scope = Scope.makeUnsafe();
  /** @type {Promise<void> | undefined} */
  let pending;
  const drawn = () => {
    /** @type {Promise<void>} */
    const draw = afterDraw(() => {
      if (pending !== draw) return pending;
      pending = undefined;
    });
    pending = draw;
    return draw;
  };
  const context = contextWithLayer(
    base ?? documentRuntimeFor(container.ownerDocument).context,
    layer,
    scope,
  );
  const registry = Context.get(context, AtomRegistry.AtomRegistry);
  const initial = registry.get(props);
  const hosted = Component.provide(component, [TooltipDismissal]);
  const root = Effect.runSync(
    mountRoot(hosted, Effect.succeed(initial), container, {
      onEmit:
        onEmit &&
        ((event) => {
          try {
            onEmit(event);
          } catch (error) {
            reportError(error);
          }
        }),
      key: `chrome-${++chromeMounts}`,
      fallback: (failure, h) => {
        onFailure?.();
        queueMicrotask(() => reportError(Cause.squash(failure.cause)));
        return h.span;
      },
    }).pipe(Effect.provideContext(context), Scope.provide(scope)),
  );
  const syncProps = (/** @type {any} */ next) => {
    root.setProps(next);
    void drawn();
  };
  const stop = registry.subscribe(props, syncProps);
  const current = registry.get(props);
  if (!Object.is(current, initial)) syncProps(current);
  return {
    /** @param {any} message */
    send(message) {
      root.send(message);
      return drawn();
    },
    committed: () => afterDraw(() => pending),
    // Closing takes the view's nodes away at once and lets each of its Mounts finish
    // letting go after. A draw it overtakes never commits.
    close: () => {
      stop();
      pending = undefined;
      void Effect.runFork(Scope.close(scope, Exit.void));
    },
  };
}
