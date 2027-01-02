/* The keyboard as the document's root hosts it: a key runs one command once, and Escape's
   last step waits for every listener of the page's (dom/keyboard/keyboard.js). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { useBoot } from "./boot.mjs";
import {
  BrowserHost,
  Effect,
  Fiber,
  Html,
  Layer,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { currentLocationLayer } from "/runtime/dom/focus.js";
import { coarsePointer } from "/runtime/base/pointer.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { handKey, KeepChromeKeys } from "/runtime/base/field-keys.js";
import {
  askKey,
  COMMAND_INVOKED,
  KeyScopeRows,
} from "/runtime/dom/keyboard/key-scopes.js";
import { sayKeys } from "/runtime/dom/keyboard/shown-keys.js";
import { Keys } from "/runtime/dom/keyboard/keyboard.js";
import { quickShortcutsAtom } from "/runtime/dom/keyboard/bindings.js";
import { withTestGlobalKeys } from "./keyboard-host.mjs";
import { createProjectedPage, settleProjection } from "./served-projection.mjs";
import { defineTestWidget } from "./test-widgets.mjs";
import { settled } from "./timing.mjs";

const { mountTree } = useBoot();

const Pressed = UiSchema.TaggedEnum({ Pressed: { command: Schema.String } });
/** A page whose own commands are the rows `rowsOf` gives for the presses so far, beside
 * any scope `other` another owner reports.
 * @param {any} t @param {(ran: readonly string[]) => any[]} rowsOf @param {object} [other] */
async function drawn(t, rowsOf, other) {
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
  t.after(async () => {
    await Effect.runPromise(Fiber.interrupt(root));
    at.remove();
  });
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

test("a key Leaf takes is prevented, and a native row's key keeps the browser's answer", async (t) => {
  // Heard on the document as Effect UI hears a key, and handed over from short of it.
  const ran = await drawn(t, () => [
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

test("a key runs its command on a keyboard of another script, and by its character on a Latin one", async (t) => {
  const ran = await drawn(t, () => [
    row("key.c", ["c"]),
    row("key.m", ["m"]),
    row("key.help", ["?"]),
    row("key.search", ["/"]),
    row("key.two", ["2"]),
    row("key.save", ["Mod+s"]),
    row("key.own", ["я"]),
    row("key.z", ["z"]),
  ]);
  /** @param {string} key @param {string} code @param {object} [held] */
  const press = async (key, code, held) => {
    const before = ran() ?? "";
    handKey(new KeyboardEvent("keydown", { key, code, ...held }));
    await settled();
    return (ran() ?? "").slice(before.length).trim().replace("key.", "");
  };
  // Arabic, Hebrew, Russian and Greek, whose C key each types a letter of its own.
  for (const key of ["ؤ", "ב", "с", "ψ"]) assert.equal(await press(key, "KeyC"), "c");
  assert.equal(await press("؟", "Slash", { shiftKey: true }), "help");
  assert.equal(await press("ы", "KeyS", { ctrlKey: true }), "save");
  // A number is the digit it names: Thai has ๑ on the key a US keyboard marks 2.
  for (const key of ["٢", "۲", "２"]) assert.equal(await press(key, "Digit2"), "two");
  assert.equal(await press("๑", "Digit2", { shiftKey: true }), "");
  // Dvorak and AZERTY: what the key types, not where it stands.
  assert.equal(await press("c", "KeyI"), "c");
  assert.equal(await press("j", "KeyC"), "");
  assert.equal(await press(",", "KeyM"), "");
  assert.equal(await press("?", "KeyM", { shiftKey: true }), "help");
  assert.equal(await press("é", "Digit2"), "");
  // Hebrew types / with the key marked Q.
  assert.equal(await press("/", "KeyQ"), "search");
  // A page's own binding in its own script comes before the key's Latin letter.
  assert.equal(await press("я", "KeyZ"), "own");
  // A letter an input method is composing with stays its text.
  assert.equal(await press("ㅊ", "KeyC", { isComposing: true }), "");
  assert.equal(await press("ㅊ", "KeyC"), "c");
});

test("a letter a list or a nearer command keeps is never read by its key's position", async (t) => {
  /** @type {string | undefined} */
  let prevented;
  const ran = await drawn(
    t,
    () => [
      row("key.comment", ["c"]),
      row("key.undo", ["z"]),
      row("key.fold", ["."]),
      row("key.search", ["/"]),
      row("key.save", ["Mod+."]),
    ],
    {
      scope: "card",
      title: "Card",
      stands: "page",
      rows: [
        row("card.own", ["с"], { native: true }),
        row("card.away", ["я"], { does: "unavailable" }),
      ],
    },
  );
  /** @param {string} key @param {string} code @param {object} [held] */
  const press = async (key, code, held) => {
    const before = ran() ?? "";
    const event = new KeyboardEvent("keydown", {
      key,
      code,
      bubbles: true,
      cancelable: true,
      ...held,
    });
    (document.activeElement ?? document.body).dispatchEvent(event);
    await settled();
    prevented = String(event.defaultPrevented);
    return (ran() ?? "").slice(before.length).trim();
  };
  // The card binds Cyrillic с and leaves the browser its answer, so the page's c never runs.
  assert.equal(await press("с", "KeyC"), "");
  assert.equal(prevented, "false");
  // Nor does its z while the card's own я can't run.
  assert.equal(await press("я", "KeyZ"), "");
  assert.equal(await press("ю", "Period"), "key.fold");

  const list = document.createElement("div");
  list.innerHTML = '<div role="option" tabindex="0">юг</div>';
  list.setAttribute("role", "listbox");
  document.body.append(list);
  t.after(() => list.remove());
  /** @type {HTMLElement} */ (list.firstElementChild).focus();
  await settled();
  for (const [key, code] of [
    ["ظ", "Slash"],
    ["ю", "Period"],
    ["ψ", "KeyC"],
  ]) {
    assert.equal(await press(key, code), "", key);
    assert.equal(prevented, "false", key);
  }
  // Ctrl types nothing, and punctuation names no item.
  assert.equal(await press("ю", "Period", { ctrlKey: true }), "key.save");
  assert.equal(await press("/", "Slash"), "key.search");
});

test("a command asked for with no key reaches its owner, each time it is asked", async (t) => {
  const ran = await drawn(t, () => [row("page.fold", ["."], { touch: "Fold" })]);
  askKey({ scope: "page", command: "page.fold" });
  await settled();
  askKey({ scope: "page", command: "page.fold" });
  await settled();
  assert.equal(ran(), "page.fold page.fold");
});

test("a command asked for once its owner no longer offers it to run reaches no one", async (t) => {
  // The command can't run once it has, as a control disables after its press.
  const ran = await drawn(t, (done) => [
    row("page.fold", ["."], { does: done.length ? "unavailable" : "runs" }),
  ]);
  askKey({ scope: "page", command: "page.fold" });
  await settled();
  askKey({ scope: "page", command: "page.fold" });
  await settled();
  assert.equal(ran(), "page.fold");
});

test("an announcement names the keys of a command whose place several owners share", async (t) => {
  await drawn(t, () => [row("page.fold", ["."])], {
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
  t.after(() => delete coarsePointer.matches);
  assert.equal(said(), "");
});

test("a scope that can't be read fails its own reporter and leaves the others", async (t) => {
  // A key spelled as no key is, which `?` couldn't list or the listener hear.
  await drawn(t, () => [row("page.fold", ["."])], {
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

test("a printed key no row binds is a miss only while printed keys are Leaf's", async (t) => {
  await drawn(t, () => [], {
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
  t.after(() => documentRuntime.registry.set(quickShortcutsAtom, true));
  await settled();
  const left = pressed("x");
  handKey(left);
  assert.equal(left.defaultPrevented, false);
});

test("Keys runs cleanly on TestGlobalEvents across taking, repeat, pending, prevented, and native rows", () =>
  withTestGlobalKeys(
    [
      {
        scope: "page",
        title: null,
        stands: "page",
        rows: [
          row("page.fold", ["."]),
          row("thread.next", ["t"], { repeat: true }),
          row("thread.reopen", ["Shift+r"], { does: "unavailable" }),
          row("thread.resolve", ["r"]),
          row("changes.next", ["h"], { does: "pending" }),
          row("test.native-companion", ["F2"], { native: true }),
        ],
      },
    ],
    ({ fire, ran }) =>
      Effect.gen(function* () {
        const commands = () => ran().map(([command]) => command);

        // Taking binding prevents default and runs its command.
        assert.equal(yield* fire({ key: "." }), true);
        assert.deepEqual(commands(), ["page.fold"]);

        // Non-repeatable held key is prevented and runs nothing (`HeldKey`).
        assert.equal(yield* fire({ key: ".", repeat: true }), true);
        assert.deepEqual(commands(), ["page.fold"]);

        // Repeatable key repeats on `repeat: true` and prevents default.
        assert.equal(yield* fire({ key: "t", repeat: true }), true);
        assert.deepEqual(commands(), ["page.fold", "thread.next"]);

        // Unavailable binding leaves default intact and runs nothing.
        assert.equal(yield* fire({ key: "R", shift: true }), false);
        assert.deepEqual(commands(), ["page.fold", "thread.next"]);

        // Pending (`waits`) binding prevents default and runs nothing.
        assert.equal(yield* fire({ key: "h" }), true);
        assert.deepEqual(commands(), ["page.fold", "thread.next"]);

        // Already-prevented event runs nothing.
        assert.equal(yield* fire({ key: "r", defaultPrevented: true }), false);
        assert.deepEqual(commands(), ["page.fold", "thread.next"]);

        // Native companion (`native: true`) runs its command without preventing default.
        assert.equal(yield* fire({ key: "F2" }), false);
        assert.deepEqual(commands(), [
          "page.fold",
          "thread.next",
          "test.native-companion",
        ]);
      }),
  ));

test("live BrowserHost TakingListener stops immediate propagation to later document listeners", async (t) => {
  const pageHeard = [];
  const ran = await drawn(t, () => [row("page.pick", ["2"])]);
  const pageListener = (event) => {
    // A page listener that ignores `defaultPrevented`, as many slide decks/apps do.
    pageHeard.push(event.key);
  };
  document.addEventListener("keydown", pageListener);
  try {
    // Unbound key reaches the page's document listener.
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }),
    );
    await settled();
    assert.deepEqual(pageHeard, ["1"]);
    assert.equal(ran(), "");

    // Bound key is taken by Leaf and stopped before the page's document listener.
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }),
    );
    await settled();
    assert.deepEqual(pageHeard, ["1"]);
    assert.equal(ran(), "page.pick");
  } finally {
    document.removeEventListener("keydown", pageListener);
  }
});

test("KeepChromeKeys claims chrome keys before body listeners and respects widget-prevented keys", async () => {
  const ran = [];
  const ChromeApp = Html.component({
    name: "ChromeKeyApp",
    model: Schema.Null,
    message: Pressed,
  }).make({
    init: () => null,
    update: ($, { command }) => {
      ran.push(command);
      return $.model;
    },
    view: (h) =>
      contents(h, [
        h.div
          .key("chrome")
          .class("lf-chrome")
          .onMount(KeepChromeKeys())
          .children(
            h.button.key("chrome-btn").attr("id", "chrome-btn").children("In chrome"),
            h.section
              .key("msg-widget")
              .attr("id", "msg-widget")
              .attr("tabindex", "0")
              .children("Film"),
          ),
        KeyScopeRows(h, {
          key: "rows",
          props: {
            scope: {
              scope: "page",
              title: null,
              stands: "page",
              rows: [row("thread.next", ["t"]), row("scroll.up", ["k"])],
            },
          },
          onEmit: { Pressed: ({ command }) => Pressed.Pressed({ command }) },
        }),
        Keys(h, { key: "keys" }),
      ]),
  });

  const at = document.createElement("div");
  document.body.append(at);
  const bodyHeard = [];
  const bodyListener = (event) => {
    bodyHeard.push(event.key);
    event.preventDefault();
  };
  document.body.addEventListener("keydown", bodyListener);
  const root = Effect.runFork(
    Layer.launch(BrowserHost.mount(ChromeApp, {}, at)).pipe(
      Effect.provide(documentRuntime.layer),
    ),
  );
  try {
    await settled();
    const chromeBtn = /** @type {HTMLElement} */ (at.querySelector("#chrome-btn"));
    chromeBtn.focus();
    chromeBtn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "t", bubbles: true, cancelable: true }),
    );
    await settled();
    assert.deepEqual(ran, ["thread.next"]);
    assert.deepEqual(bodyHeard, []);

    // A widget inside a message in chrome preventing `k` (even when replacing itself)
    // keeps `k` from Leaf.
    const widget = /** @type {HTMLElement} */ (at.querySelector("#msg-widget"));
    let widgetAnswered = 0;
    widget.addEventListener("keydown", (event) => {
      if (event.key !== "k") return;
      event.preventDefault();
      widgetAnswered += 1;
      const redrawn = /** @type {HTMLElement} */ (widget.cloneNode());
      redrawn.textContent = "Film, playing";
      widget.replaceWith(redrawn);
      redrawn.focus();
    });
    widget.focus();
    widget.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", bubbles: true, cancelable: true }),
    );
    await settled();
    assert.equal(widgetAnswered, 1);
    assert.deepEqual(ran, ["thread.next"]);

    // Outside chrome on `document.body`, the page's body listener prevents `t` before Leaf.
    bodyHeard.length = 0;
    chromeBtn.blur();
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "t", bubbles: true, cancelable: true }),
    );
    await settled();
    assert.deepEqual(bodyHeard, ["t"]);
    assert.deepEqual(ran, ["thread.next"]);
  } finally {
    document.body.removeEventListener("keydown", bodyListener);
    await Effect.runPromise(Fiber.interrupt(root));
    at.remove();
  }
});

test("CloseRequests without CloseWatcher yields to an earlier window Escape listener before taking last step", async (t) => {
  const savedCloseWatcher = Reflect.get(window, "CloseWatcher");
  Reflect.deleteProperty(window, "CloseWatcher");
  let popupOpen = true;
  const popupListener = (event) => {
    if (event.key !== "Escape" || !popupOpen) return;
    event.preventDefault();
    popupOpen = false;
  };
  window.addEventListener("keydown", popupListener);
  try {
    const ran = await drawn(t, () => [
      row("navigation.page", ["Escape"], { last: true }),
    ]);
    // First Escape is taken by the page's window popup listener.
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    );
    await settled();
    assert.equal(popupOpen, false);
    assert.equal(ran(), "");

    // Second Escape reaches CloseRequests and runs the last step.
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    );
    await settled();
    assert.equal(ran(), "navigation.page");
  } finally {
    window.removeEventListener("keydown", popupListener);
    if (savedCloseWatcher !== undefined)
      Reflect.set(window, "CloseWatcher", savedCloseWatcher);
  }
});

test("clickedCommands ignores a press on lf-draft words and announces live command controls", async (t) => {
  const page = createProjectedPage({
    html: '<main><lf-draft id="d"><pre>Saved words.</pre></lf-draft></main>',
  });
  const { default: Draft } = await import("../../packages/default/widgets/lf-draft.ts");
  defineTestWidget("lf-draft", Draft);
  page.adopt();

  const invoked = [];
  const onInvoked = (event) => invoked.push(event.detail.id);
  document.addEventListener(COMMAND_INVOKED, onInvoked);
  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes, { keys: true, layer: currentLocationLayer });
  t.after(() => {
    document.removeEventListener(COMMAND_INVOKED, onInvoked);
    tree.close();
    host.remove();
  });
  await settleProjection();

  // Clicking `.lf-draft-body` and Edit on a real `<lf-draft>` must not fire `code.copy`.
  const body = /** @type {HTMLElement} */ (host.querySelector("#d .lf-draft-body"));
  assert.ok(body, "lf-draft body rendered");
  body.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
  await settleProjection();
  const edit = /** @type {HTMLElement} */ (
    host.querySelector('#d [data-lf-draft-action="edit"]')
  );
  assert.ok(edit, "lf-draft edit control rendered");
  edit.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
  await settleProjection();
  assert.equal(invoked.includes("code.copy"), false);
  // Clicking the live Save control while editing DOES announce `draft.save`.
  const save = /** @type {HTMLElement} */ (
    host.querySelector('#d [data-lf-draft-action="save"]')
  );
  assert.ok(save, "lf-draft save control rendered");
  save.focus();
  await settleProjection();
  save.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
  await settleProjection();
  assert.equal(invoked.includes("draft.save"), true);
});
