/* The readings of the browser's own state that the keyboard's place and its owners'
   commands read through `get`: the native layers open (dom/layer-stack.js), the page's
   selection (dom/native-selection.js, annotations/composing/capture.js) and a box's caret
   (dom/focus-targets.js), each as a press or the next reading finds it. */
import assert from "node:assert/strict";
import test from "node:test";
import { byUser } from "./user-event.mjs";
import { Atom, Layer } from "/vendor/effect-ui.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { hearLayers, nativeLayers } from "/runtime/dom/layer-stack.js";
import { selectionCollapsed } from "/runtime/dom/native-selection.js";
import { selectsPageWords } from "/runtime/annotations/composing/capture.js";
import {
  caretAtKey,
  fieldCaret,
  fieldMoved,
  fieldCaretsLayer,
} from "/runtime/dom/focus-targets.js";
import { currentLocationLayer } from "/runtime/dom/focus.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import {
  KEY_SCOPE,
  declareContainerScope,
  keyLocation,
} from "/runtime/dom/keyboard/key-location.js";
import { readKeys } from "/runtime/dom/keyboard/key-reading.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";

// The root's hearing of focus, and its reading of the carets as each key goes down.
provideDocumentLayer(document, Layer.merge(currentLocationLayer, fieldCaretsLayer));

const { registry } = documentRuntime;
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
// The registry's nodes.
const readings = () => registry.getNodes().size;

// The document's root hears its layers (dom/layer-stack.js, `hearDocumentLayers`), and
// no root stands here, so each test hears them as the root would.
test("a reading of the layers through get reads a modal once the task that opened it has run", async (t) => {
  const stopHearing = hearLayers(document);
  const dialog = document.createElement("dialog");
  document.body.append(dialog);
  const modal = (get) => nativeLayers(get).some((layer) => layer.kind === "modal");
  const reading = Atom.make(modal);
  const heard = [];
  const stop = registry.subscribe(reading, (standing) => heard.push(standing));
  t.after(() => {
    stop();
    stopHearing();
    dialog.close();
    dialog.remove();
  });
  assert.equal(registry.get(reading), false);
  dialog.showModal();
  assert.equal(modal(readAtom), true);
  await Promise.resolve();
  assert.deepEqual(heard, [true]);
});

// A layer stays in the tree it opens in, so a shadow root that hears its layers, as
// every stage Leaf builds does (shadow-stage.js), hears its own, and one no one hears,
// as a web component's own, is heard by nobody. A layer taken out of the page, which
// closes with no event, is let go of as it leaves.
test("a reading of the layers hears a modal in a staged root, and none in a root no one stages", async (t) => {
  const stopHearing = hearLayers(document);
  const outer = document.createElement("div");
  const outerRoot = outer.attachShadow({ mode: "open" });
  const stopHearingStage = hearLayers(outerRoot);
  const staged = outerRoot.appendChild(document.createElement("dialog"));
  const inner = outerRoot.appendChild(document.createElement("div"));
  const unstaged = inner
    .attachShadow({ mode: "closed" })
    .appendChild(document.createElement("dialog"));
  document.body.append(outer);
  const modal = (get) => nativeLayers(get).some((layer) => layer.kind === "modal");
  const reading = Atom.make(modal);
  const stop = registry.subscribe(reading, () => {});
  t.after(() => {
    stop();
    stopHearing();
    stopHearingStage();
    outer.remove();
  });
  unstaged.showModal();
  await Promise.resolve();
  assert.equal(registry.get(reading), false);
  unstaged.close();
  staged.showModal();
  await Promise.resolve();
  assert.equal(registry.get(reading), true);
  const closed = new Promise((resolve) =>
    staged.addEventListener("close", resolve, { once: true }),
  );
  staged.close();
  await closed;
  assert.equal(registry.get(reading), false);
  staged.showModal();
  await Promise.resolve();
  assert.equal(registry.get(reading), true);
  // An observer made after the report's watch hears the removal after it.
  const removed = new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      resolve();
    });
    observer.observe(outerRoot, { childList: true, subtree: true });
  });
  staged.remove();
  await removed;
  assert.equal(registry.get(reading), false);
});

// A modal opened over another, as the command reference over the image viewer, is the
// user's: the one beneath is inert and keeps no key, so Escape takes the step of the
// scope the user is in rather than leaving it to the browser.
test("a modal beneath the one the user is in keeps Escape from no scope of theirs", async (t) => {
  const stopHearing = hearLayers(document);
  const beneath = document.body.appendChild(document.createElement("dialog"));
  const over = document.body.appendChild(document.createElement("dialog"));
  over.setAttribute(KEY_SCOPE, "over");
  const field = over.appendChild(document.createElement("button"));
  const scope = {
    scope: "over",
    title: "Over",
    stands: "around",
    rows: [{ command: "over.close", title: "close", keys: ["Escape"], does: "runs" }],
  };
  t.after(() => {
    stopHearing();
    over.close();
    beneath.close();
    over.remove();
    beneath.remove();
  });
  beneath.showModal();
  over.showModal();
  field.focus();
  await Promise.resolve();
  const reading = readKeys({ location: readAtom(keyLocation), scopes: [scope] }, true);
  assert.equal(reading.closes?.command, "over.close");
});

// An uncancelled popover `beforetoggle` reports `"popover"` immediately (even before
// `:popover-open` matches during a declarative `popovertarget` activation) so Escape
// arriving before the queued `toggle` leaves dismissal to the browser; a cancelled
// `beforetoggle` reports nothing, and a `closing` `beforetoggle` clears it at once.
test("a popover opening reports its kind at beforetoggle unless prevented or closed", async (t) => {
  const stopHearing = hearLayers(document);
  const popover = document.body.appendChild(document.createElement("div"));
  popover.setAttribute("popover", "auto");
  const count = (get) => nativeLayers(get).filter((l) => l.root === popover).length;
  const reading = Atom.make(count);
  const stop = registry.subscribe(reading, () => {});
  t.after(() => {
    stop();
    stopHearing();
    popover.remove();
  });
  const fire = (newState, cancelable = true) => {
    const ev = new window.Event("beforetoggle", { cancelable });
    Object.defineProperty(ev, "newState", { value: newState });
    popover.dispatchEvent(ev);
  };
  const cancelOnce = (ev) => ev.preventDefault();
  popover.addEventListener("beforetoggle", cancelOnce, { once: true });
  fire("open");
  assert.equal(registry.get(reading), 0);

  fire("open");
  assert.equal(registry.get(reading), 1);
  assert.equal(nativeLayers().at(-1)?.kind, "popover");

  fire("closed", false);
  assert.equal(registry.get(reading), 0);
});

test("a press reads the page's selection as it stands, and a reaction follows its selectionchange", (t) => {
  const words = document.createElement("p");
  words.textContent = "hello world";
  document.body.append(words);
  const reading = Atom.make((get) => selectionCollapsed(get));
  getSelection().removeAllRanges();
  const stop = registry.subscribe(reading, () => {});
  t.after(() => {
    stop();
    getSelection().removeAllRanges();
    words.remove();
  });
  assert.equal(registry.get(reading), true);
  const range = document.createRange();
  range.selectNodeContents(words);
  getSelection().addRange(range);
  // Before the browser says so, a press reads the words selected.
  assert.equal(selectionCollapsed(readAtom), false);
  assert.equal(selectsPageWords(readAtom), true);
  document.dispatchEvent(new Event("selectionchange"));
  assert.equal(registry.get(reading), false);
});

test("a press reads a selection a gesture grew before its selectionchange", () => {
  const words = document.createElement("p");
  words.textContent = "Words on the page";
  document.body.append(words);
  const reading = Atom.make((get) => selectsPageWords(get));
  const stop = registry.subscribe(reading, () => {});
  try {
    const range = document.createRange();
    range.setStart(words.firstChild, 0);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    assert.equal(registry.get(reading), false);
    // The selection grows as a gesture grows it, whose selectionchange is still to come.
    range.setEnd(words.firstChild, 5);
    assert.equal(selectsPageWords(readAtom), true);
  } finally {
    stop();
    getSelection().removeAllRanges();
    words.remove();
  }
});

test("a reading of a box's caret as a key went down follows the next key's caret", async (t) => {
  const box = document.createElement("textarea");
  box.value = "hello";
  box.setSelectionRange(5, 5);
  document.body.append(box);
  t.after(() => box.remove());
  const atStart = Atom.make((get) => {
    fieldCaret(get, box);
    const [start, end] = caretAtKey(get, box) ?? [box.selectionStart, box.selectionEnd];
    return start === 0 && end === 0;
  });
  const stop = registry.subscribe(atStart, () => {});
  const press = () =>
    box.dispatchEvent(
      byUser(
        new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, composed: true }),
      ),
    );
  try {
    press();
    // The box's own handling of the key moves its caret, and says so, while the key's
    // caret still stands.
    box.setSelectionRange(0, 0);
    fieldMoved(box);
    assert.equal(registry.get(atStart), false);
    // The next key goes down before the first key's task ends, at the caret's new place.
    press();
    assert.equal(registry.get(atStart), true);
  } finally {
    stop();
    await settled();
  }
});

test("a field's moves wake only that field's readings, and cost nothing while none reads", async (t) => {
  const [typed, read] = [
    document.createElement("input"),
    document.createElement("input"),
  ];
  document.body.append(typed, read);
  t.after(() => [typed, read].forEach((box) => box.remove()));
  await settled();
  const before = readings();
  fieldMoved(typed);
  assert.equal(readings(), before);
  let reads = 0;
  const reading = Atom.make((get) => {
    reads += 1;
    return fieldCaret(get, read);
  });
  const stop = registry.subscribe(reading, () => {});
  try {
    registry.get(reading);
    const after = reads;
    fieldMoved(typed);
    assert.equal(reads, after);
    fieldMoved(read);
    assert.equal(reads, after + 1);
  } finally {
    stop();
  }
});

test("a focused selected tab includes its panel's single scope after its tablist, only in the same native layer", async (t) => {
  const stopHearing = hearLayers(document);
  const scopeAtom = Atom.make("question:widget:q1");
  declareContainerScope((get, el) => (el === panel ? get(scopeAtom) : null));
  const tablist = document.createElement("div");
  tablist.setAttribute("role", "tablist");
  tablist.setAttribute(KEY_SCOPE, "strip");
  const tab = document.createElement("button");
  tab.setAttribute("role", "tab");
  tab.setAttribute("aria-selected", "false");
  const label = document.createElement("span");
  label.tabIndex = 0;
  label.textContent = "One";
  tab.append(label);
  tablist.append(tab);
  const panel = document.createElement("div");
  // happy-dom lacks `ariaControlsElements` reflection, so bind the element reference directly.
  tab.ariaControlsElements = [panel];
  const modal = document.createElement("dialog");
  document.body.append(tablist, panel, modal);
  const stop = registry.subscribe(keyLocation, () => {});
  t.after(() => {
    stop();
    declareContainerScope(() => null);
    stopHearing();
    if (modal.open) modal.close();
    [tablist, panel, modal].forEach((el) => el.remove());
  });

  const aroundScopes = () =>
    registry
      .get(keyLocation)
      .around.flatMap((entry) => ("scope" in entry ? [entry.scope] : []));

  tab.focus();
  assert.equal(aroundScopes().includes("question:widget:q1"), false);

  tab.setAttribute("aria-selected", "true");
  await Promise.resolve();
  assert.deepEqual(aroundScopes().slice(0, 2), ["strip", "question:widget:q1"]);

  // Dropping to no single question reactively clears the scope without moving focus.
  registry.set(scopeAtom, null);
  assert.equal(aroundScopes().includes("question:widget:q1"), false);
  registry.set(scopeAtom, "question:widget:q1");
  assert.equal(aroundScopes().includes("question:widget:q1"), true);

  // Focusing a descendant observes both `aria-selected` and `aria-controls` on the tab.
  tab.setAttribute("aria-selected", "false");
  label.focus();
  await Promise.resolve();
  assert.equal(aroundScopes().includes("question:widget:q1"), false);
  tab.setAttribute("aria-selected", "true");
  await Promise.resolve();
  assert.equal(aroundScopes().includes("question:widget:q1"), true);
  tab.ariaControlsElements = [];
  tab.setAttribute("aria-controls", "");
  await Promise.resolve();
  assert.equal(aroundScopes().includes("question:widget:q1"), false);
  tab.ariaControlsElements = [panel];
  tab.setAttribute("aria-controls", "panel");
  await Promise.resolve();
  assert.equal(aroundScopes().includes("question:widget:q1"), true);

  // A tab in a modal does not activate a panel outside it; moving both in restores it.
  modal.append(tablist);
  modal.showModal();
  tab.focus();
  await Promise.resolve();
  assert.equal(aroundScopes().includes("question:widget:q1"), false);
  modal.close();
  modal.append(panel);
  modal.showModal();
  tab.focus();
  await Promise.resolve();
  assert.equal(aroundScopes().includes("question:widget:q1"), true);
});
