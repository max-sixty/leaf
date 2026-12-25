/* The keyboard as the document's root hosts it: a key runs one command once, and Escape's
   last step waits for every listener of the page's (dom/keyboard/keyboard.js). */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
  Atom,
  BrowserHost,
  Component,
  Effect,
  Fiber,
  Html,
  Layer,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { coarsePointer } from "/runtime/base/pointer.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { handKey } from "/runtime/base/field-keys.js";
import { KeyScopeRows } from "/runtime/dom/keyboard/key-scopes.js";
import { askKey, declareKeys } from "/runtime/dom/keyboard/outside-keys.js";
import { sayKeys } from "/runtime/dom/keyboard/shown-keys.js";
import { Keys, keyboardProviders } from "/runtime/dom/keyboard/keyboard.js";
import { quickShortcutsAtom } from "/runtime/dom/keyboard/bindings.js";

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const Pressed = UiSchema.TaggedEnum({ Pressed: { command: Schema.String } });
/** A page whose own commands are the rows `rowsOf` gives for the presses so far, beside
 * any scope `other` another owner reports.
 * @param {(ran: readonly string[]) => any[]} rowsOf @param {object} [other] */
async function drawn(rowsOf, other) {
  const Owner = Html.component({
    name: "Owner",
    model: Schema.Array(Schema.String),
    message: Pressed,
  }).make({
    init: () => [],
    update: ($, { command }) => [...$.model, command],
    view: (h, ran) =>
      contents(h, [
        h.p.key("ran").children(ran.join(" ")),
        KeyScopeRows(h, {
          key: "rows",
          props: {
            scope: {
              scope: "page",
              title: null,
              stands: "page",
              rows: rowsOf(ran),
            },
          },
          onEmit: { Pressed: ({ command }) => Pressed.Pressed({ command }) },
        }),
        other && KeyScopeRows(h, { key: "other", props: { scope: other } }),
        Keys(h, { key: "keys" }),
      ]),
  });
  const at = document.createElement("div");
  document.body.append(at);
  const root = Effect.runFork(
    Layer.launch(
      BrowserHost.mount(Owner.pipe(Component.provide(keyboardProviders)), {}, at),
    ).pipe(Effect.provide(documentRuntime.layer)),
  );
  after(() => Effect.runPromise(Fiber.interrupt(root)));
  await settled();
  return () => at.querySelector("p")?.textContent;
}
/** @param {string} command @param {string[]} keys @param {object} [facts] */
const row = (command, keys, facts = {}) => ({
  command,
  title: command,
  keys,
  does: "runs",
  ...facts,
});
/** @param {string} key */
const pressed = (key) => new KeyboardEvent("keydown", { key, cancelable: true });

test("a key Leaf takes is prevented, and a native row's key keeps the browser's answer", async () => {
  // Heard on the document as Effect UI hears a key, and handed over from short of it.
  const ran = await drawn(() => [
    row("page.fold", ["."]),
    row("page.leave", ["Tab"], { native: true }),
  ]);
  const fold = new KeyboardEvent("keydown", {
    key: ".",
    bubbles: true,
    cancelable: true,
  });
  assert.equal(document.body.dispatchEvent(fold), false);
  await settled();
  assert.equal(ran(), "page.fold");
  const handed = pressed(".");
  assert.equal(handKey(handed), true);
  assert.equal(handed.defaultPrevented, true);
  await settled();
  assert.equal(ran(), "page.fold page.fold");
  const leave = new KeyboardEvent("keydown", {
    key: "Tab",
    bubbles: true,
    cancelable: true,
  });
  assert.equal(document.body.dispatchEvent(leave), true);
  await settled();
  assert.equal(ran(), "page.fold page.fold page.leave");
  // A native row's key handed over says Leaf ran it, so the place that handed it keeps
  // it from the page (base/field-keys.js, `KeepChromeKeys`), and keeps the browser's
  // answer; a key no row binds says nothing ran.
  const handedLeave = pressed("Tab");
  assert.equal(handKey(handedLeave), true);
  assert.equal(handedLeave.defaultPrevented, false);
  const unbound = pressed("ArrowUp");
  assert.equal(handKey(unbound), false);
  assert.equal(unbound.defaultPrevented, false);
  await settled();
  assert.equal(ran(), "page.fold page.fold page.leave page.leave");
});

test("a command asked for with no key reaches its owner, each time it is asked", async () => {
  const ran = await drawn(() => [row("page.fold", ["."], { touch: "Fold" })]);
  askKey({ scope: "page", command: "page.fold" });
  await settled();
  askKey({ scope: "page", command: "page.fold" });
  await settled();
  assert.equal(ran(), "page.fold page.fold");
});

test("a command asked for once its owner no longer offers it to run reaches no one", async () => {
  // The command can't run once it has, as a control disables after its press.
  const ran = await drawn((done) => [
    row("page.fold", ["."], { does: done.length ? "unavailable" : "runs" }),
  ]);
  askKey({ scope: "page", command: "page.fold" });
  await settled();
  askKey({ scope: "page", command: "page.fold" });
  await settled();
  assert.equal(ran(), "page.fold");
});

test("an announcement names the keys of a command whose place several owners share", async () => {
  await drawn(() => [row("page.fold", ["."])]);
  // A second owner at the page's place, reporting from outside the root.
  const stop = declareKeys(
    Atom.make(() => [
      {
        scope: "page",
        title: null,
        stands: "page",
        rows: [{ command: "page.walk", title: "walk", keys: ["t"], does: "runs" }],
      },
    ]),
    () => {},
  );
  after(stop);
  await settled();
  const said = () =>
    sayKeys(
      (atom) => documentRuntime.registry.get(atom),
      ({ command }) => command === "page.walk" || command === "page.fold",
    );
  assert.equal(said(), ". page.fold, t walk");
  // A touchscreen hears no keys, as it is shown none.
  Object.defineProperty(coarsePointer, "matches", {
    configurable: true,
    get: () => true,
  });
  after(() => delete coarsePointer.matches);
  assert.equal(said(), "");
});

test("a scope that can't be read fails its own reporter and leaves the others", async () => {
  // A key spelled as no key is, which `?` couldn't list or the listener hear.
  await drawn(() => [row("page.fold", ["."])], {
    scope: "page",
    title: "Broken",
    stands: "page",
    rows: [row("page.copy", ["R"])],
  });
  const said = sayKeys(
    (atom) => documentRuntime.registry.get(atom),
    ({ command }) => command === "page.fold" || command === "page.copy",
  );
  assert.equal(said, ". page.fold");
});

test("a held key repeats only where its row declares repeat", async () => {
  const ran = await drawn(() => [
    row("page.walk", ["t"], { repeat: true }),
    row("page.toggle", ["."]),
  ]);
  const dispatch = (/** @type {string} */ key, /** @type {boolean} */ repeat) =>
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true }),
    );
  assert.equal(dispatch("t", true), false);
  assert.equal(dispatch(".", true), false);
  await settled();
  assert.equal(ran(), "page.walk");
  assert.equal(dispatch(".", false), false);
  await settled();
  assert.equal(ran(), "page.walk page.toggle");
});

// Last, since the scope it draws claims every key for the tests after it.
test("a printed key no row binds is a miss only while printed keys are Leaf's", async () => {
  await drawn(() => [], {
    scope: "go-to",
    title: "Go to",
    stands: "over",
    claims: "all",
    rows: [row("go.miss", [], { misses: true })],
  });
  const taken = pressed("x");
  assert.equal(handKey(taken), true);
  assert.equal(taken.defaultPrevented, true);
  // With quick shortcuts off, a letter is the page's, as every printed binding is.
  documentRuntime.registry.set(quickShortcutsAtom, false);
  after(() => documentRuntime.registry.set(quickShortcutsAtom, true));
  await settled();
  const left = pressed("x");
  handKey(left);
  assert.equal(left.defaultPrevented, false);
});
