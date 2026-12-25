/* The keyboard as the document's root hosts it (dom/keyboard/keyboard.js), for a test
   with no root of its own, and an owner outside Effect UI that gives an element a key
   scope (dom/keyboard/outside-keys.js, `declareKeys`). */
import {
  Atom,
  BrowserHost,
  Component,
  Effect,
  Fiber,
  Html,
  Layer,
  Schema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { documentContextFor } from "/runtime/base/document-context.js";
import { Keys, keyboardProviders } from "/runtime/dom/keyboard/keyboard.js";
import { KEY_SCOPE } from "/runtime/dom/keyboard/key-location.js";
import { declareKeys } from "/runtime/dom/keyboard/outside-keys.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import "./page-inputs.mjs";

/** The script running now ends, and what it queued runs. */
export const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Host the keyboard for the length of the test `t`, with a `view` that reports to it as
 *  the document's root draws one, drawn in `at`, and the `layer` its presses run in, and
 *  read what it reads now. A view that reports keys draws here: the keyboard hears only
 *  the views its own root draws.
 * @param {{ after: (fn: () => unknown) => void }} t @param {any} [view] @param {any} [layer]
 * @param {Element} [at] */
export async function hostKeyboard(
  t,
  view = null,
  layer = Layer.empty,
  at = document.createElement("div"),
) {
  const Root = Html.component({
    name: "Root",
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      contents(h, [Keys(h, { key: "keys" }), view && view(h, { key: "view" })]),
  });
  if (!at.isConnected) document.body.append(at);
  const root = Effect.runFork(
    Layer.launch(
      BrowserHost.mount(Root.pipe(Component.provide(keyboardProviders)), {}, at),
    ).pipe(
      Effect.provide(Layer.merge(documentRuntime.layer, layer)),
      // The services the document's root draws its views with, as a box's needs.
      Effect.provideContext(documentContextFor(document)),
    ),
  );
  t.after(async () => {
    await Effect.runPromise(Fiber.interrupt(root));
    at.remove();
  });
  await settled();
  return () => keyReading((atom) => documentRuntime.registry.get(atom))?.reading;
}

/** Give `element` the scope `name` of `rows`, each a key row that runs, and hear each
 *  press of one by its command; returns what takes it back.
 * @param {Element} element @param {string} name @param {any[]} rows
 * @param {(command: string, binding: string | null) => void} press */
export function scopeOn(element, name, rows, press) {
  element.setAttribute(KEY_SCOPE, name);
  const withdraw = declareKeys(
    Atom.make(() => [
      {
        scope: name,
        title: name,
        stands: "around",
        rows: rows.map((row) => ({ title: row.command, does: "runs", ...row })),
      },
    ]),
    ({ command }, _scope, binding) => press(command, binding),
  );
  return () => {
    withdraw();
    element.removeAttribute(KEY_SCOPE);
  };
}
