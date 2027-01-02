/* The keyboard as the document's root hosts it (dom/keyboard/keyboard.js), for a test
   with no root of its own, and the keys a test offers through it, drawn as the chrome
   draws an owner's (dom/keyboard/key-scopes.js, `reportedKeys`). */
import {
  Atom,
  BrowserHost,
  Command,
  Component,
  Effect,
  Fiber,
  Html,
  Layer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { TestHost } from "effect/ui/testing";
import { HtmlPlay, TestGlobalEvents } from "effect/ui/html/testing";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { currentLocationLayer } from "/runtime/dom/focus.js";
import { Keys } from "/runtime/dom/keyboard/keyboard.js";
import { KEY_SCOPE } from "/runtime/dom/keyboard/key-location.js";
import { KeyScopeRows, reportedKeys } from "/runtime/dom/keyboard/key-scopes.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { PanelNav } from "/runtime/panel/panel-nav.js";
import { pageInputsLayer } from "./page-inputs.mjs";
import { settled } from "./timing.mjs";

const offers = createStateAtom(
  /** @type {readonly { name: string, Keys: any }[]} */ ([]),
);
let offered = 0;
/** Offer the commands of `scopes`, an atom of key scopes, through the hosted keyboard, and
 *  hear each press of one; returns what withdraws them.
 * @param {any} scopes
 * @param {(row: { command: string }, scope: { scope: string }, binding: string | null) => void} press */
export function offerKeys(scopes, press) {
  const name = `Offered${(offered += 1)}`;
  const Keys = reportedKeys(name, scopes, ({ command, scope, binding }) =>
    Command.make(`${name}.press`, {}, () =>
      Effect.sync(() => {
        press({ command }, { scope }, binding);
        return Component.noop;
      }),
    ).make({}),
  );
  offers.set([...offers.peek(), { name, Keys }]);
  return () => void offers.set(offers.peek().filter((one) => one.name !== name));
}
/** What `offerKeys` offers, for a test that hosts the keyboard itself. */
export const OfferedKeys = Html.component({
  name: "OfferedKeys",
  model: Schema.Null,
  message: Schema.Never,
  reads: { offers: UiAtom.share(offers.atom, { name: "OfferedKeys" }) },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    contents(
      h,
      h.reads.offers.map(({ name, Keys }) => Keys(h, { key: name })),
    ),
});

/** Host the keyboard for the length of the test `t`, with a `view` that reports to it as
 *  the document's root draws one, drawn in `at`, and the `layer` its presses run in (over
 *  explicit `base` context when supplied), and read what it reads now. A view that
 *  reports keys draws here: the keyboard hears only the views its own root draws.
 * @param {{ after: (fn: () => unknown) => void }} t @param {any} [view] @param {any} [layer]
 * @param {Element} [at] @param {any} [base] */
export async function hostKeyboard(
  t,
  view = null,
  layer = Layer.empty,
  at = document.createElement("div"),
  base = documentRuntime.context,
) {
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
        view && view(h, { key: "view" }),
        OfferedKeys(h, { key: "offered" }),
      ]),
  });
  if (!at.isConnected) document.body.append(at);
  const env = Layer.merge(pageInputsLayer, layer).pipe(
    Layer.provideMerge(Layer.succeedContext(base)),
  );
  const root = Effect.runFork(
    Layer.launch(BrowserHost.mount(Root, {}, at)).pipe(Effect.provide(env)),
  );
  t.after(async () => {
    await Effect.runPromise(Fiber.interrupt(root));
    at.remove();
  });
  await settled();
  return () => keyReading((atom) => documentRuntime.registry.get(atom)).reading;
}

/** Give `element` the scope `name` of `rows`, each a key row that runs, and hear each
 *  press of one by its command; returns what takes it back.
 * @param {Element} element @param {string} name @param {any[]} rows
 * @param {(command: string, binding: string | null) => void} press */
export function scopeOn(element, name, rows, press) {
  element.setAttribute(KEY_SCOPE, name);
  const withdraw = offerKeys(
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

/** Force `document.hasFocus()` to return `true` for the length of `t` so
 *  `advertisesKeys` draws `aria-keyshortcuts` and menu key badges as in a focused tab.
 * @param {{ after: (fn: () => unknown) => void }} t */
export function withFocusedWindow(t) {
  const originalHasFocus = document.hasFocus;
  document.hasFocus = () => true;
  window.dispatchEvent(new window.Event("focus"));
  t.after(() => {
    document.hasFocus = originalHasFocus;
    window.dispatchEvent(new window.Event("focus"));
  });
}

const GlobalScopePressed = UiSchema.TaggedEnum({
  Hit: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
});

/** Mount `Keys` alongside `scopes` (and optional `extraChildren` key views) on
 *  `TestHost` + `TestGlobalEvents` with `currentLocationLayer`, returning a `fire`
 *  helper and recorded `[command, binding]` invocations.
 * @param {readonly any[]} scopes
 * @param {(ctx: { fire: (payload: object) => Effect.Effect<boolean, never, TestGlobalEvents>, ran: () => readonly (readonly [string, string | null])[], clear: () => void }) => Effect.Effect<void, any, any>} body
 * @param {readonly ((h: any, key: string) => any)[]} [extraChildren] */
export function withTestGlobalKeys(scopes, body, extraChildren = []) {
  const ran = [];
  const Root = Html.component({
    name: "TestGlobalKeysHarness",
    model: Schema.Null,
    message: GlobalScopePressed,
  }).make({
    init: () => null,
    update: {
      Hit: ($, { command, binding }) => {
        ran.push([command, binding]);
        return $.model;
      },
    },
    view: (h) =>
      contents(h, [
        ...extraChildren.map((draw, i) => draw(h, `extra-${i}`)),
        ...scopes.map((scope, i) =>
          KeyScopeRows(h, {
            key: `scope-${i}`,
            props: { scope },
            onEmit: {
              Pressed: ({ command, binding }) =>
                GlobalScopePressed.Hit({ command, binding }),
            },
          }),
        ),
        Keys(h, { key: "keys" }),
      ]),
  });
  const env = currentLocationLayer.pipe(
    Layer.provideMerge(TestHost.layer()),
    Layer.provideMerge(TestGlobalEvents.layer),
    // `PageKeys` leaves the panel through it, which no test here opens.
    Layer.provideMerge(Layer.succeed(PanelNav, /** @type {any} */ ({}))),
    Layer.provideMerge(documentRuntime.layer),
  );
  return Effect.gen(function* () {
    yield* HtmlPlay.make(Root, {});
    yield* TestHost.settle;
    yield* Effect.promise(() => Promise.resolve());
    yield* TestHost.settle;
    const fire = (payload) =>
      Effect.gen(function* () {
        const prevented = yield* TestGlobalEvents.fire("document", "keydown", payload);
        yield* TestHost.settle;
        yield* Effect.promise(() => Promise.resolve());
        yield* TestHost.settle;
        return prevented;
      });
    yield* body({ fire, ran: () => [...ran], clear: () => (ran.length = 0) });
  }).pipe(Effect.scoped, Effect.provide(env), Effect.runPromise);
}
