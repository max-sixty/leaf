/* Generated composer controls follow shared readings without replacing the editor.
 * The native textarea stands in for leaf-text's textarea contract: CodeMirror and
 * browser geometry are exercised by the existing composer browser journeys. The frame
 * draws in Effect UI's flush, a microtask after the paint that asks for it, so each
 * reading waits a task (`drawn`). */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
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
import {
  coveredBox,
  holdsDraftWith,
  publishInputHint,
  syncInput,
  wireInput,
  writesInWith,
} from "/runtime/annotations/composing/input.js";
import { Errors } from "/runtime/transport/errors.js";
import { getService } from "/runtime/base/document-context.js";
import { focusDestination } from "/runtime/dom/focus.js";
import { installMoveSelection } from "/runtime/dom/dom-move.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { hearKey } from "/runtime/dom/keyboard/key-events.js";
import { Keys, keyboardProviders } from "/runtime/dom/keyboard/keyboard.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { contents } from "/runtime/lib/effect-helpers.js";

const drawn = () => new Promise((resolve) => setTimeout(resolve, 0));

// The keyboard the document's root hosts, which a box's frame reports its keys to from
// its own root (dom/keyboard/outside-keys.js, `relayedKeyboard`), and the keys that run
// `command` where the user is now.
async function keyboard(t) {
  const Page = Html.component({
    name: "Page",
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => contents(h, [Keys(h, { key: "keys" })]),
  });
  const at = document.createElement("div");
  document.body.append(at);
  const root = Effect.runFork(
    Layer.launch(
      BrowserHost.mount(Page.pipe(Component.provide(keyboardProviders)), {}, at),
    ).pipe(Effect.provide(documentRuntime.layer)),
  );
  t.after(async () => {
    await Effect.runPromise(Fiber.interrupt(root));
    at.remove();
  });
  await drawn();
  return (command) =>
    (keyReading(readAtom)?.reading.bindings ?? [])
      .filter(({ to }) => to.command === command)
      .map(({ binding }) => binding);
}

function composer(t, options = {}) {
  const row = document.createElement("div");
  const input = document.createElement("textarea");
  input.restartHistory = () => {};
  input.checkVisibility = () => true;
  input.value = "Kept words";
  row.append(input);
  document.body.append(row);
  const sync = wireInput(input, {
    hint: "Comment",
    sends: "send",
    save: () => {},
    send: () => {},
    ...options,
  });
  const field = row.querySelector("leaf-composition-field");
  t.after(() => row.remove());
  return { row, input, sync, field, button: sync.button() };
}

test("composer chrome reacts to errors and availability while preserving the editor and controls", async (t) => {
  let busy = false;
  const { row, input, sync, button } = composer(t, { busy: () => busy });
  input.setSelectionRange(2, 6);
  const cover = row.querySelector(".lf-compose-error");
  assert.equal(button.getAttribute("aria-disabled"), "false");
  busy = true;
  sync();
  await drawn();
  assert.equal(button.getAttribute("aria-disabled"), "true");
  busy = false;
  sync();
  await drawn();
  const failure = getService(Errors).raiseError("Please review these words", {
    subject: input,
    announce: false,
  });
  await drawn();
  assert.equal(cover.hidden, false);
  assert.equal(cover.textContent.trim(), "Please review these words");
  assert.equal(button.getAttribute("aria-disabled"), "true");
  failure.clear();
  await drawn();
  assert.equal(cover.hidden, true);
  assert.equal(button.getAttribute("aria-disabled"), "false");
  sync.load("Kept words");
  await drawn();
  assert.equal(row.querySelector("textarea"), input);
  assert.equal(row.querySelector(".lf-compose-submit"), button);
  assert.equal(input.value, "Kept words");
  assert.equal(input.selectionStart, 2);
  assert.equal(input.selectionEnd, 6);
});

test("focus, contextual hints and errors leave unrelated composition readings alone", async (t) => {
  t.after(() => publishInputHint(null));
  const reads = [0, 0, 0];
  const fields = reads.map((_, index) =>
    composer(t, {
      hint: () => {
        reads[index]++;
        return `Comment ${index}`;
      },
    }),
  );
  const settled = drawn;
  await settled();
  const before = [...reads];
  publishInputHint({ box: fields[0].input, label: "c" });
  await settled();
  assert.equal(fields[0].input.placeholder, "Comment 0 c");
  assert.deepEqual(reads, [before[0] + 1, before[1], before[2]]);
  focusDestination(fields[1].input, "move");
  await settled();
  assert.match(fields[1].input.placeholder, /⏎/);
  assert.deepEqual(reads, [before[0] + 1, before[1] + 1, before[2]]);
  const failure = getService(Errors).raiseError("Read these words", {
    subject: fields[1].input,
    announce: false,
  });
  await settled();
  assert.equal(fields[1].button.getAttribute("aria-disabled"), "true");
  assert.deepEqual(reads, [before[0] + 1, before[1] + 2, before[2]]);
  fields[1].input.checkVisibility = () => false;
  syncInput(fields[1].input);
  await settled();
  assert.equal(fields[1].row.querySelector(".lf-compose-error").hidden, true);
  assert.equal(fields[1].button.getAttribute("aria-disabled"), "false");
  assert.equal(reads[0], before[0] + 1);
  assert.equal(reads[2], before[2]);
  failure.clear();
});

test("a box whose words cover its placeholder lends its own corner the key that enters them", (t) => {
  const { input, field, sync } = composer(t);
  const frame = field.querySelector("div.lf-compose-field");
  assert.deepEqual(coveredBox(readAtom, input), {
    frame,
    key: frame?.querySelector(":scope > .lf-compose-key"),
  });
  // In the words, the key is a letter typed.
  focusDestination(input, "move");
  assert.equal(coveredBox(readAtom, input), null);
  input.blur();
  // An empty box says the key in its placeholder.
  sync.load("");
  assert.equal(coveredBox(readAtom, input), null);
});

test("a reading of a box's cover through get follows a draft it loads", async (t) => {
  const { input, sync } = composer(t);
  sync.load("");
  await Promise.resolve();
  const cover = Atom.make((get) => coveredBox(get, input)?.key ?? null);
  const stop = documentRuntime.registry.mount(cover);
  t.after(stop);
  assert.equal(documentRuntime.registry.get(cover), null);
  // A draft arriving while the user is elsewhere covers the placeholder.
  sync.load("Kept words");
  await Promise.resolve();
  assert.equal(
    documentRuntime.registry.get(cover),
    coveredBox(readAtom, input)?.key ?? null,
  );
  assert.notEqual(documentRuntime.registry.get(cover), null);
});

test("dictation and send trade the same field seat as its draft changes", async (t) => {
  const previous = globalThis.SpeechRecognition;
  globalThis.SpeechRecognition = class {};
  t.after(() => {
    globalThis.SpeechRecognition = previous;
  });
  const { row, input, field, sync, button } = composer(t);
  const microphone = row.querySelector(".lf-compose-dictate");
  assert.equal(microphone.hidden, true);
  assert.equal(button.hidden, false);
  sync.load("");
  await drawn();
  assert.equal(microphone.hidden, false);
  assert.equal(button.hidden, true);
  assert.equal(
    field.querySelector(".lf-compose-field").hasAttribute("data-lf-words"),
    false,
  );
  input.value = "A new thought";
  input.dispatchEvent(new Event("input"));
  await drawn();
  assert.equal(microphone.hidden, true);
  assert.equal(button.hidden, false);
  assert.equal(
    field.querySelector(".lf-compose-field").hasAttribute("data-lf-words"),
    true,
  );
});

test("the microphone's keys run it while the empty box shows it, as its press does", async (t) => {
  const previous = globalThis.SpeechRecognition;
  globalThis.SpeechRecognition = class {};
  t.after(() => {
    globalThis.SpeechRecognition = previous;
  });
  const keysOf = await keyboard(t);
  const { row, input, sync } = composer(t);
  await drawn();
  const microphone = row.querySelector(".lf-compose-dictate");
  assert.equal(sync.empty(readAtom), false);
  assert.equal(microphone.hidden, true);
  // The frame draws in the flush after the change, before any later key goes down.
  input.value = "";
  input.dispatchEvent(new Event("input"));
  assert.equal(sync.empty(readAtom), true);
  await drawn();
  assert.equal(microphone.hidden, false);
  microphone.focus();
  await drawn();
  assert.deepEqual(keysOf("text.dictate"), ["Enter", " "]);
  input.value = "Words again";
  input.dispatchEvent(new Event("input"));
  await drawn();
  assert.equal(microphone.hidden, true);
  assert.deepEqual(keysOf("text.dictate"), []);
});

test("a rewrite's generated save control shares its action row with retained discard, and turns to Delete once emptied", async (t) => {
  const actions = document.createElement("span");
  const discard = document.createElement("button");
  discard.textContent = "Discard";
  actions.append(discard);
  document.body.append(actions);
  t.after(() => actions.remove());
  // A rewrite emptied of words deletes its message (message-edit.js), so its control
  // turns to Delete and stays live, rather than Save drawn live and doing nothing.
  const box = { input: null };
  const word = () => (box.input?.value.trim() === "" ? "delete" : "save");
  const { input, field, sync, button } = composer(t, {
    submitIn: actions,
    sendClass: "lf-msg-control lf-msg-edit-save",
    sends: word,
    action: word,
    hasContent: () => true,
  });
  box.input = input;
  const symbol = () =>
    button.querySelector(":scope > svg[data-lf-icon]")?.dataset.lfIcon;
  assert.equal(actions.querySelector(".lf-msg-edit-save"), button);
  assert.equal(actions.firstElementChild, discard);
  assert.equal(button.getAttribute("aria-label"), "Save");
  assert.equal(symbol(), "save");
  sync.load("");
  await drawn();
  assert.equal(button.getAttribute("aria-label"), "Delete");
  assert.equal(symbol(), "delete");
  assert.equal(button.getAttribute("aria-disabled"), "false");
  assert.equal(actions.querySelector(".lf-msg-edit-save"), button);
  assert.equal(field.querySelector("textarea"), input);
  assert.equal(actions.firstElementChild, discard);
});

test("a send settling after the field leaves does not resubscribe the detached view", async (t) => {
  t.after(() => publishInputHint(null));
  let busy = false;
  let reads = 0;
  const { row, input, sync } = composer(t, {
    busy: () => {
      reads++;
      return busy;
    },
  });
  await drawn();
  row.remove();
  syncInput(input);
  await drawn();
  const before = reads;
  busy = true;
  publishInputHint({ box: input, label: "c" });
  await drawn();
  assert.equal(reads, before);
  document.body.append(row);
  await drawn();
  assert.equal(sync.button()?.getAttribute("aria-disabled"), "true");
  assert.equal(input.placeholder, "Comment c");
});

test("a box draws its placeholder once it says more, lets it go as the box leaves, and draws it again", async (t) => {
  const { row, input } = composer(t);
  await drawn();
  const hint = () => input.querySelector(":scope > .lf-compose-placeholder");
  // A box whose placeholder says only its plain words mounts nothing for it.
  assert.equal(hint(), null);
  // The caret in names the send key beside the words.
  input.focus();
  await drawn();
  assert.ok(hint());
  row.remove();
  await drawn();
  assert.equal(hint(), null);
  assert.equal(input.querySelector(".lf-compose-press, [slot='end']"), null);
  document.body.append(row);
  input.focus();
  await drawn();
  assert.ok(hint());
});

test("a frame that fails leaves the editor and its words on the page", async (t) => {
  let alternate = null;
  const { input, sync } = composer(t, { altLabel: () => alternate });
  await drawn();
  const report = globalThis.reportError;
  globalThis.reportError = () => {};
  t.after(() => (globalThis.reportError = report));
  // A word the view can't draw, as a bug in a caller would give it.
  alternate = Symbol("no word");
  sync();
  await drawn();
  assert.equal(input.isConnected, true);
  assert.equal(input.value, "Kept words");
});

test("a frame that fails its first draw leaves the box wired and its words kept", (t) => {
  const report = globalThis.reportError;
  globalThis.reportError = () => {};
  t.after(() => (globalThis.reportError = report));
  const row = document.createElement("div");
  const input = document.createElement("textarea");
  input.restartHistory = () => {};
  input.checkVisibility = () => true;
  row.append(input);
  document.body.append(row);
  t.after(() => row.remove());
  const saved = [];
  // A node the frame can't hold, as a bug in a caller would give it, fails the first draw.
  const sync = wireInput(input, {
    hint: "Comment",
    sends: "send",
    fieldNodes: [/** @type {any} */ ({})],
    save: (value) => saved.push(value),
    send: () => {},
  });
  assert.equal(input.isConnected, true);
  assert.equal(sync.composition().field, null);
  assert.equal(sync.button(), null);
  input.value = "Words typed after";
  input.dispatchEvent(new Event("input"));
  assert.deepEqual(saved, ["Words typed after"]);
});

test("a box that comes back draws its frame again, holding its editor and its owner's nodes", async (t) => {
  const own = document.createElement("button");
  own.className = "own-node";
  const { row, input, sync } = composer(t, { fieldNodes: [own] });
  await drawn();
  const field = sync.composition().field;
  assert.equal(input.parentElement, field);
  assert.equal(own.parentElement, field);
  const send = sync.button();
  assert.ok(send);
  row.remove();
  await drawn();
  // The frame went with the box.
  assert.equal(sync.composition().frame.childElementCount, 0);
  // The editor stays in the box while it is out of the page, so a box put back finds it.
  assert.equal(row.contains(input), true);
  document.body.append(row);
  await drawn();
  const again = sync.composition().field;
  assert.ok(again && again !== field && again.isConnected);
  assert.equal(input.parentElement, again);
  assert.equal(own.parentElement, again);
  assert.ok(sync.button() && sync.button() !== send && sync.button()?.isConnected);
  assert.equal(input.value, "Kept words");
});

test("a box wired out of the page draws its views only as it arrives, and a lasting one at once and for good", async (t) => {
  const wire = (lasting) => {
    const row = document.createElement("div");
    const input = document.createElement("textarea");
    input.restartHistory = () => {};
    input.checkVisibility = () => true;
    row.append(input);
    const sync = wireInput(input, {
      hint: "Comment",
      sends: "send",
      save: () => {},
      send: () => {},
      lasting,
    });
    t.after(() => row.remove());
    return { row, sync };
  };
  const passing = wire(false);
  assert.equal(passing.sync.composition().frame.childElementCount, 0);
  document.body.append(passing.row);
  await drawn();
  assert.ok(passing.sync.composition().field);
  const kept = wire(true);
  const field = kept.sync.composition().field;
  assert.ok(field);
  document.body.append(kept.row);
  await drawn();
  kept.row.remove();
  await drawn();
  assert.equal(kept.sync.composition().field, field);
});

test("a box wired out of the page and taken away before it stood mounts nothing", async (t) => {
  const row = document.createElement("div");
  const input = document.createElement("textarea");
  input.restartHistory = () => {};
  input.checkVisibility = () => true;
  row.append(input);
  const sync = wireInput(input, {
    hint: "Comment",
    sends: "send",
    // A placeholder that says more and a press at rest, each of which has a view.
    hintParts: () => "Waiting on you",
    enters: () => ({ word: "Next", keys: ["n"], run: () => {} }),
    save: () => {},
    send: () => {},
  });
  document.body.append(row);
  row.remove();
  await drawn();
  t.after(() => row.remove());
  assert.equal(sync.composition().frame.childElementCount, 0);
  assert.equal(input.querySelector(".lf-compose-placeholder, .lf-compose-press"), null);
});

test("a box wired out of the page arrives in its seat without moving a connected editor", async (t) => {
  let holds = 0;
  installMoveSelection((placed) => {
    if ([...placed].some((node) => node.isConnected)) holds += 1;
    return null;
  });
  t.after(() => installMoveSelection(() => null));
  const row = document.createElement("div");
  const input = document.createElement("textarea");
  input.restartHistory = () => {};
  input.checkVisibility = () => true;
  row.append(input);
  wireInput(input, {
    hint: "Comment",
    sends: "send",
    save: () => {},
    send: () => {},
  });
  assert.equal(input.isConnected, false);
  assert.equal(row.querySelector("textarea"), null);
  document.body.append(row);
  t.after(() => row.remove());
  await drawn();
  assert.equal(row.querySelector("textarea"), input);
  assert.equal(holds, 0);
});

test("a press of the microphone, by pointer or by key, starts one dictation, and its key says it ran once", async (t) => {
  const previous = globalThis.SpeechRecognition;
  let started = 0;
  globalThis.SpeechRecognition = class {
    start() {
      started += 1;
    }
    stop() {}
    abort() {}
    addEventListener() {}
  };
  const heard = [];
  const hear = (event) => heard.push(event.detail);
  document.addEventListener("lf-command-invoked", hear);
  t.after(() => {
    globalThis.SpeechRecognition = previous;
    document.removeEventListener("lf-command-invoked", hear);
  });
  await keyboard(t);
  const { row, sync } = composer(t);
  sync.load("");
  await drawn();
  const microphone = row.querySelector(".lf-compose-dictate");
  assert.equal(microphone.hidden, false);
  microphone.click();
  await drawn();
  assert.equal(started, 1);
  sync.cancelDictation();
  microphone.focus();
  await drawn();
  // The keyboard takes the key, so the microphone's own press doesn't start a second.
  assert.equal(
    hearKey(new KeyboardEvent("keydown", { key: "Enter", cancelable: true })),
    true,
  );
  await drawn();
  assert.equal(started, 2);
  assert.deepEqual(
    heard.map(({ id, binding }) => [id, binding]),
    [["text.dictate", "Enter"]],
  );
});

test("ephemeral wired boxes leave no mounted registry nodes behind once removed", async (t) => {
  // Warm module-level atoms first so the baseline measures only per-box nodes.
  const warm = composer(t);
  await drawn();
  warm.row.remove();
  await drawn();
  const baseline = documentRuntime.registry.getNodes().size;
  for (let i = 0; i < 5; i += 1) {
    const { row } = composer(t);
    await drawn();
    row.remove();
  }
  await drawn();
  assert.equal(documentRuntime.registry.getNodes().size, baseline);
});

test("writesInWith ignores unrelated focus moves elsewhere on the page", async (t) => {
  const { input } = composer(t);
  const otherA = document.createElement("button");
  const otherB = document.createElement("button");
  document.body.append(otherA, otherB);
  t.after(() => {
    otherA.remove();
    otherB.remove();
  });
  await drawn();

  let notifications = 0;
  const derived = Atom.make((get) => writesInWith(get, input));
  const stop = documentRuntime.registry.subscribe(derived, () => {
    notifications += 1;
  });
  t.after(stop);

  focusDestination(otherA, "move");
  focusDestination(otherB, "move");
  assert.equal(notifications, 0);

  focusDestination(input, "move");
  assert.equal(notifications, 1);
  assert.equal(documentRuntime.registry.get(derived), true);

  focusDestination(otherA, "move");
  assert.equal(notifications, 2);
  assert.equal(documentRuntime.registry.get(derived), false);
});

test("LeafText placeholder setter skips unchanged attribute writes and clears absent values", async (t) => {
  const { textField } = await import("/runtime/annotations/composing/text-field.js");
  const field = textField();
  document.body.append(field);
  t.after(() => field.remove());
  field.placeholder = "Comment";
  await Promise.resolve();

  const writes = [];
  const observer = new MutationObserver((records) => writes.push(...records));
  observer.observe(field, { attributes: true, attributeOldValue: true });
  t.after(() => observer.disconnect());

  // Re-assigning the same value writes nothing (no unchanged-write finding).
  field.placeholder = "Comment";
  await Promise.resolve();
  assert.deepEqual(
    writes.map((r) => r.attributeName),
    [],
  );

  // Setting to empty removes the attribute; repeating empty writes nothing.
  field.placeholder = "";
  await Promise.resolve();
  assert.equal(field.hasAttribute("placeholder"), false);
  assert.equal(field.placeholder, "");
  writes.length = 0;
  field.placeholder = "";
  await Promise.resolve();
  assert.deepEqual(
    writes.map((r) => r.attributeName),
    [],
  );
});

test("holdsDraftWith read from accessibleName during wireInput follows subsequent edits", (t) => {
  const row = document.createElement("div");
  const input = document.createElement("textarea");
  input.restartHistory = () => {};
  input.checkVisibility = () => true;
  row.append(input);
  document.body.append(row);
  t.after(() => row.remove());

  const hasDraft = Atom.make((get) => holdsDraftWith(get, input));
  wireInput(input, {
    hint: "Comment",
    accessibleName: () => (readAtom(hasDraft) ? "Draft" : "Comment"),
    sends: "send",
    save: () => {},
    send: () => {},
  });
  const seen = [];
  const stop = documentRuntime.registry.subscribe(hasDraft, (next) => seen.push(next));
  t.after(stop);

  assert.equal(readAtom(hasDraft), false);
  input.value = "Could";
  input.dispatchEvent(new Event("input"));
  assert.equal(readAtom(hasDraft), true);
  assert.deepEqual(seen, [true]);
});

test("holdsDraftWith and writesInWith evaluated before wireInput follow edits and focus once wired", (t) => {
  const row = document.createElement("div");
  const input = document.createElement("textarea");
  input.restartHistory = () => {};
  input.checkVisibility = () => true;
  row.append(input);
  document.body.append(row);
  t.after(() => row.remove());

  const hasDraft = Atom.make((get) => holdsDraftWith(get, input));
  const writing = Atom.make((get) => writesInWith(get, input));
  const stopDraft = documentRuntime.registry.subscribe(hasDraft, () => {});
  const stopWriting = documentRuntime.registry.subscribe(writing, () => {});
  t.after(() => {
    stopDraft();
    stopWriting();
  });

  assert.equal(readAtom(hasDraft), false);
  assert.equal(readAtom(writing), false);

  wireInput(input, {
    hint: "Comment",
    sends: "send",
    save: () => {},
    send: () => {},
  });

  input.value = "Wired";
  input.dispatchEvent(new Event("input"));
  assert.equal(readAtom(hasDraft), true);

  focusDestination(input, "move");
  assert.equal(readAtom(writing), true);
});

test("mounting writingAtom holds a shared dictation atom across a macrotask handoff and cancels once released", async (t) => {
  const recognizers = [];
  const previous = globalThis.SpeechRecognition;
  globalThis.SpeechRecognition = class {
    aborted = false;
    start() {
      recognizers.push(this);
      this.onstart?.();
    }
    stop() {
      this.onend?.();
    }
    abort() {
      this.aborted = true;
      this.onend?.();
    }
  };
  t.after(() => {
    globalThis.SpeechRecognition = previous;
  });

  const mountBox = (dictationKey) => {
    const row = document.createElement("div");
    const input = document.createElement("textarea");
    input.restartHistory = () => {};
    input.edit = (text) => {
      input.value = text;
    };
    input.checkVisibility = () => true;
    row.append(input);
    const sync = wireInput(input, {
      hint: "Reply",
      sends: "send",
      dictationKey,
      save: () => {},
      send: () => {},
    });
    document.body.append(row);
    return { row, input, sync };
  };

  const first = mountBox("reply:handoff-test");
  t.after(() => first.row.remove());
  await drawn();
  first.row.querySelector(".lf-compose-dictate").click();
  await drawn();
  assert.equal(recognizers.length, 1);
  assert.equal(recognizers[0].aborted, false);

  // Hold via writingAtom (as holdReplyCompositions does), remove surface 1, and cross a
  // macrotask boundary: the shared dictation atom must stay mounted and listening.
  const releaseHold = documentRuntime.registry.mount(first.sync.writingAtom);
  t.after(releaseHold);
  first.row.remove();
  await drawn();
  assert.equal(recognizers[0].aborted, false);

  // Surface 2 mounts on the same key and takes over; releasing the hold keeps listening.
  const second = mountBox("reply:handoff-test");
  t.after(() => second.row.remove());
  await drawn();
  releaseHold();
  await drawn();
  assert.equal(recognizers[0].aborted, false);

  // Removing surface 2 leaves zero subscribers, so Effect's finalizer aborts recognition.
  second.row.remove();
  await drawn();
  assert.equal(recognizers[0].aborted, true);
});
