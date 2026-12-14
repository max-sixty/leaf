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
import { Keys, keyboardProviders } from "/runtime/dom/keyboard/keyboard.js";
import { KEY_SCOPE } from "/runtime/dom/keyboard/key-location.js";
import { declareKeys } from "/runtime/dom/keyboard/outside-keys.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { contents } from "/runtime/lib/effect-helpers.js";

/** The script running now ends, and what it queued runs. */
export const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Host the keyboard for the length of the test `t`, with the views in `beside` that
 *  report to it as the chrome draws them, and read what it reads now.
 * @param {{ after: (fn: () => unknown) => void }} t @param {readonly any[]} beside */
export async function hostKeyboard(t, beside = []) {
  const Root = Html.component({
    name: "Root",
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      contents(h, [
        Keys(h, { key: "keys" }),
        ...beside.map((View, at) => View(h, { key: `beside-${at}` })),
      ]),
  });
  const at = document.createElement("div");
  document.body.append(at);
  const root = Effect.runFork(
    Layer.launch(
      BrowserHost.mount(Root.pipe(Component.provide(keyboardProviders)), {}, at),
    ).pipe(Effect.provide(documentRuntime.layer)),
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
