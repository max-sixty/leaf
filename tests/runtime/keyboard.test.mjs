/* The keyboard as the document's root hosts it: a key runs one command once, and Escape's
   last step waits for every listener of the page's (dom/keyboard/keyboard.js). */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
  BrowserHost,
  Effect,
  Exit,
  Fiber,
  Html,
  Layer,
  Schema,
  Scope,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { coarsePointer } from "/runtime/base/pointer.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { handKey, searchFieldsLayer } from "/runtime/base/field-keys.js";
import { askKey, KeyScopeRows } from "/runtime/dom/keyboard/key-scopes.js";
import { sayKeys } from "/runtime/dom/keyboard/shown-keys.js";
import { Keys } from "/runtime/dom/keyboard/keyboard.js";
import { quickShortcutsAtom } from "/runtime/dom/keyboard/bindings.js";
import { settled } from "./timing.mjs";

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
    Layer.launch(BrowserHost.mount(Owner, {}, at)).pipe(
      Effect.provide(documentRuntime.layer),
    ),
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

test("searchFieldsLayer auto-wires Leaf search inputs while leaving plain author search inputs untouched", async () => {
  const ran = await drawn(() => [
    row("page.fold", ["."]),
    row("page.leave", ["Escape"]),
  ]);
  const scope = Scope.makeUnsafe();
  await Effect.runPromise(
    Layer.buildWithScope(searchFieldsLayer, scope).pipe(
      Effect.provide(documentRuntime.layer),
    ),
  );
  const leafSearch = document.createElement("input");
  leafSearch.type = "search";
  leafSearch.className = "lf-search-input";
  const authorSearch = document.createElement("input");
  authorSearch.type = "search";
  document.body.append(leafSearch, authorSearch);

  /** @type {string[]} */
  const bodyHeard = [];
  const hearBody = (/** @type {Event} */ e) =>
    bodyHeard.push(`${e.type}:${/** @type {KeyboardEvent} */ (e).key}`);
  for (const type of ["keydown", "keypress", "keyup"])
    document.body.addEventListener(type, hearBody);

  try {
    // Un-prevented bound key in a Leaf search input runs Leaf's command and never bubbles to body.
    const bound = new KeyboardEvent("keydown", {
      key: ".",
      bubbles: true,
      cancelable: true,
    });
    assert.equal(leafSearch.dispatchEvent(bound), false);
    leafSearch.dispatchEvent(new KeyboardEvent("keyup", { key: ".", bubbles: true }));
    await settled();
    assert.equal(ran(), "page.fold");
    assert.deepEqual(bodyHeard, []);

    // A key prevented by the field's own handler stays with that handler (`prevented: "stays"`).
    leafSearch.addEventListener(
      "keydown",
      (e) => {
        if (e.key === ".") e.preventDefault();
      },
      { capture: true, once: true },
    );
    const stayed = new KeyboardEvent("keydown", {
      key: ".",
      bubbles: true,
      cancelable: true,
    });
    assert.equal(leafSearch.dispatchEvent(stayed), false);
    await settled();
    assert.equal(ran(), "page.fold");
    assert.deepEqual(bodyHeard, []);

    // Escape while composing prevents Chromium's search clear without firing Leaf's Escape command.
    const composingEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    assert.equal(leafSearch.dispatchEvent(composingEsc), false);
    await settled();
    assert.equal(ran(), "page.fold");

    // On a phone, `change` blurs Leaf's search input; on desktop it keeps focus.
    leafSearch.focus();
    assert.equal(document.activeElement, leafSearch);
    leafSearch.dispatchEvent(new Event("change", { bubbles: true }));
    assert.equal(document.activeElement, leafSearch);
    Object.defineProperty(coarsePointer, "matches", {
      configurable: true,
      get: () => true,
    });
    try {
      leafSearch.dispatchEvent(new Event("change", { bubbles: true }));
      assert.notEqual(document.activeElement, leafSearch);

      // A plain author `<input type="search">` keeps bubbling and is not blurred on `change`.
      authorSearch.focus();
      assert.equal(document.activeElement, authorSearch);
      authorSearch.dispatchEvent(new Event("change", { bubbles: true }));
      assert.equal(document.activeElement, authorSearch);
      authorSearch.dispatchEvent(
        new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true }),
      );
      assert.deepEqual(bodyHeard, ["keydown:x"]);
    } finally {
      delete coarsePointer.matches;
    }
  } finally {
    for (const type of ["keydown", "keypress", "keyup"])
      document.body.removeEventListener(type, hearBody);
    leafSearch.remove();
    authorSearch.remove();
    await Effect.runPromise(Scope.close(scope, Exit.void));
  }
});

test("an announcement names the keys of a command whose place several owners share", async () => {
  await drawn(() => [row("page.fold", ["."])], {
    scope: "page",
    title: null,
    stands: "page",
    rows: [row("page.walk", ["t"], { title: "walk" })],
  });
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
