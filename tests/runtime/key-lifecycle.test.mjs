/* What the register's readings hold and let go of as declarations and the
   preference they read move: a scope refused on its first reading leaves no reading
   behind, and one that replaces another the same moment stands validated; a key pass
   asks for no frame of its own; a reading that moves and moves back within a task
   writes nothing, nor does a focused control's scope stated again with the Escape it
   wins; the keys a control and a command say follow the preference and a
   control's `disabled`, as a view reading them through `get` does; asking for keys
   keeps nothing; and a press and a frame ask a scope's predicates as they stand,
   whatever they read, with no mark. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import {
  commandScope,
  keys,
  paintKeys,
  projectCommandScope,
  reflectFirstScopes,
  reflectKeys,
  scopesAt,
} from "/runtime/dom/keyboard/scopes.js";
import {
  commandKeysNow,
  controlKeys,
  paintCoreControls,
  paintedReaching,
  reachingNow,
} from "/runtime/dom/keyboard/control-keys.js";
import { setQuickShortcuts } from "/runtime/dom/keyboard/bindings.js";
import { dispatchKey } from "/runtime/dom/keyboard/dispatch.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { hearLayers, nativeLayers } from "/runtime/dom/layer-stack.js";
import { adoptShadowStage } from "/runtime/dom/shadow-stage.js";
import { selectionCollapsed } from "/runtime/dom/native-selection.js";
import { selectsPageWords } from "/runtime/annotations/composing/capture.js";
import { caretAtKey, fieldCaret, fieldMoved } from "/runtime/dom/focus-targets.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { mountRepaint } from "/runtime/dom/repaint.js";
import { nextRender } from "/runtime/lib/frame-pass.js";

const { registry } = documentRuntime;
// What the register reports, as the browser's `reportError` would show it.
const reported = [];
globalThis.reportError = (error) => reported.push(error.message);
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const frame = () => new Promise((resolve) => nextRender(resolve));
// The registry's nodes.
const readings = () => registry.getNodes().size;
// A section holding a button, in the page.
function placed() {
  const owner = document.createElement("section");
  const button = document.createElement("button");
  owner.append(button);
  document.body.append(owner);
  return { owner, button };
}

test("a scope refused on its first reading in place of a valid one leaves no reading behind", async () => {
  // Settle the nodes a first reflection makes for the page as a whole.
  const warm = document.createElement("section");
  document.body.append(warm);
  keys(warm, "Warm", [{ id: "probe.warm", title: "A", keys: ["F9"], run: () => {} }]);
  reflectFirstScopes();
  warm.remove();
  await settled();
  reflectKeys();
  await settled();
  const owner = document.createElement("section");
  document.body.append(owner);
  const baseline = readings();
  reported.length = 0;
  try {
    keys(owner, "Valid", [
      { id: "probe.valid", title: "A", keys: ["F3"], run: () => {} },
    ]);
    reflectFirstScopes();
    reflectKeys();
    keys(owner, "Ambiguous", [
      { id: "probe.first", title: "First", keys: ["F4"], run: () => {} },
      { id: "probe.second", title: "Second", keys: ["F4"], run: () => {} },
    ]);
    reflectFirstScopes();
    reflectKeys();
    await settled();
    assert.equal(reported.length, 1);
    assert.deepEqual(scopesAt(owner), []);
    assert.equal(readings(), baseline, "the element, still in the page, is heard");
  } finally {
    owner.remove();
  }
});

test("a refused scope's predicates stop reading what they read", async () => {
  const flag = createStateAtom(true);
  let reads = 0;
  const owner = document.createElement("section");
  document.body.append(owner);
  reported.length = 0;
  try {
    keys(owner, "Valid", [
      { id: "probe.valid", title: "A", keys: ["F3"], run: () => {} },
    ]);
    reflectFirstScopes();
    reflectKeys();
    keys(owner, "Ambiguous", [
      {
        id: "probe.first",
        title: "First",
        keys: ["F4"],
        when: (get) => (reads++, get(flag.atom)),
        run: () => {},
      },
      { id: "probe.second", title: "Second", keys: ["F4"], run: () => {} },
    ]);
    reflectFirstScopes();
    reflectKeys();
    await settled();
    const after = reads;
    flag.set(false);
    await settled();
    flag.set(true);
    await settled();
    assert.deepEqual(scopesAt(owner), []);
    assert.equal(reads, after);
  } finally {
    owner.remove();
    flag.dispose();
  }
});

test("a valid scope that says what the one it replaced said stands validated", () => {
  reported.length = 0;
  const conflict = createStateAtom(false);
  const owner = document.createElement("section");
  document.body.append(owner);
  try {
    keys(owner, "Before", [
      { id: "probe.before", title: "A", keys: ["F5"], run: () => {} },
    ]);
    reflectFirstScopes();
    reflectKeys();
    const after = keys(owner, "After", [
      { id: "probe.after", title: "A", keys: ["F5"], run: () => {} },
      {
        id: "probe.later",
        title: "B",
        keys: ["F5"],
        when: (get) => get(conflict.atom),
        run: () => {},
      },
    ]);
    reflectFirstScopes();
    reflectKeys();
    // A conflict arising later is reported; the validated scope stands.
    conflict.set(true);
    reflectKeys();
    assert.equal(reported.length, 1);
    assert.ok(scopesAt(owner).some((scope) => scope.rows === after));
  } finally {
    owner.remove();
    conflict.dispose();
  }
});

test("withdrawing from a control no projector gave a scope keeps no reading", () => {
  const control = document.createElement("button");
  document.body.append(control);
  try {
    const before = readings();
    projectCommandScope(control, Symbol("unscoped"), null);
    assert.equal(readings(), before);
  } finally {
    control.remove();
  }
});

test("painting a control's keys asks for no second frame", async (t) => {
  const flag = createStateAtom(false);
  let frames = 0;
  mountRepaint([
    reflectFirstScopes,
    () => frames++,
    () => paintCoreControls(paintedReaching()),
    reflectKeys,
  ]);
  const { owner, button } = placed();
  t.after(() => {
    mountRepaint([]);
    owner.remove();
    flag.dispose();
  });
  keys(owner, "Around", [
    {
      id: "probe.around",
      title: "Press",
      keys: ["p"],
      control: button,
      when: (get) => get(flag.atom),
    },
  ]);
  keys(button, "Own", [{ id: "probe.own", title: "Own", keys: ["F7"], run: () => {} }]);
  button.focus();
  for (let turn = 0; turn < 3; turn++) await frame();
  frames = 0;
  flag.set(true);
  for (let turn = 0; turn < 4; turn++) await frame();
  assert.match(button.getAttribute("aria-keyshortcuts") ?? "", /\bp\b/);
  assert.equal(frames, 1);
});

test("a reading that moves and moves back within a task writes nothing", async (t) => {
  const flag = createStateAtom(true);
  mountRepaint([
    reflectFirstScopes,
    () => paintCoreControls(paintedReaching()),
    reflectKeys,
  ]);
  const { owner, button } = placed();
  t.after(() => {
    mountRepaint([]);
    owner.remove();
    flag.dispose();
  });
  keys(owner, "Gated", [
    {
      id: "probe.gated",
      title: "Press",
      keys: ["F8"],
      control: button,
      when: (get) => get(flag.atom),
    },
  ]);
  for (let turn = 0; turn < 3; turn++) await frame();
  const writes = [];
  const watch = new MutationObserver((records) =>
    writes.push(
      ...records.map((record) => `${record.target.localName} ${record.attributeName}`),
    ),
  );
  watch.observe(owner, { attributes: true, subtree: true });
  flag.set(false);
  flag.set(true);
  for (let turn = 0; turn < 3; turn++) await frame();
  await settled();
  watch.disconnect();
  assert.deepEqual(writes, []);
});

test("the keys a control and a command say follow the preference and the control's disabled", () => {
  const { owner, button } = placed();
  keys(owner, "Quick", [
    { id: "probe.quick", title: "Char", keys: ["q"], control: button },
  ]);
  const view = Atom.make((get) => commandKeysNow(get, "probe.quick"));
  const stop = registry.mount(view);
  try {
    reflectFirstScopes();
    reflectKeys();
    button.focus();
    paintCoreControls(paintedReaching());
    assert.deepEqual(
      [
        controlKeys(paintedReaching(), button),
        commandKeysNow(readAtom, "probe.quick"),
        registry.get(view),
      ],
      [[["q"]], ["q"], ["q"]],
    );
    setQuickShortcuts(false);
    assert.deepEqual(
      [
        controlKeys(paintedReaching(), button),
        commandKeysNow(readAtom, "probe.quick"),
        registry.get(view),
      ],
      [[], [], []],
    );
    setQuickShortcuts(true);
    button.disabled = true;
    paintKeys();
    reflectKeys();
    assert.deepEqual(
      [controlKeys(paintedReaching(), button), commandKeysNow(readAtom, "probe.quick")],
      [[], []],
    );
    // A view hears what the frame finds in the document once a frame paints it.
    paintCoreControls(paintedReaching());
    assert.deepEqual(registry.get(view), []);
  } finally {
    stop();
    setQuickShortcuts(true);
    owner.remove();
  }
});

test("a contribution's availability follows a widget's own state at the next key pass", async () => {
  const { registerContribution } = await import("/runtime/features/contributions.js");
  const owner = document.createElement("div");
  owner.dataset.ok = "1";
  document.body.append(owner);
  const scope = commandScope("Contributed", [
    {
      id: "probe.contributed",
      title: "Act",
      keys: ["F6"],
      when: () => owner.dataset.ok === "1",
      run: () => {},
    },
  ]);
  const offered = registerContribution({
    key: "probe-contributor",
    target: owner,
    read: () => ({
      entries: [
        {
          key: "act",
          label: "Act",
          icon: "check",
          scope,
          activation: "probe.contributed",
        },
      ],
    }),
  });
  try {
    reflectKeys();
    await settled();
    assert.equal(offered.entry("act")?.disabled, false);
    // The widget's own state, which no atom holds; a sibling's button declared since
    // runs the pass.
    owner.dataset.ok = "0";
    const sibling = placed();
    keys(sibling.owner, "Sibling", [
      {
        id: "probe.sibling",
        title: "Act",
        keys: ["F7"],
        control: sibling.button,
      },
    ]);
    reflectFirstScopes();
    reflectKeys();
    await settled();
    assert.equal(offered.entry("act")?.disabled, true);
    sibling.owner.remove();
  } finally {
    offered.unregister();
    owner.remove();
  }
});

test("a read of the painted keys keeps its value where nothing it paints moved, and a press reads the keys as they stand", async (t) => {
  const { owner, button } = placed();
  // A package's own state, which no atom holds.
  let live = true;
  keys(owner, "Live", [
    {
      id: "probe.live",
      title: "Live",
      keys: ["F6"],
      control: button,
      when: () => live,
    },
  ]);
  const seen = [];
  mountRepaint([
    reflectFirstScopes,
    () => seen.push(paintedReaching()),
    () => seen.push(paintedReaching()),
  ]);
  t.after(() => {
    mountRepaint([]);
    owner.remove();
  });
  button.focus();
  await frame();
  assert.equal(seen.length, 2);
  assert.equal(seen[0], seen[1]);
  assert.equal(seen[0].commands.has("probe.live"), true);
  live = false;
  assert.equal(reachingNow().commands.has("probe.live"), false);
  assert.equal(paintedReaching().commands.has("probe.live"), false);
});

test("asking for a command's keys keeps nothing", async () => {
  commandKeysNow(readAtom, "probe.none");
  reflectKeys();
  for (let turn = 0; turn < 3; turn++) await settled();
  const before = readings();
  for (let index = 0; index < 20; index++)
    commandKeysNow(readAtom, `probe.none-${index}`);
  await settled();
  assert.equal(readings(), before);
});

test("a press and a frame ask a page scope's predicates as they stand, with no mark", async () => {
  const { pageScope } = await import("/runtime/dom/keyboard/register.js");
  // A package's own state, which no atom holds and nothing marks as it changes.
  let open = true;
  let ran = 0;
  const remove = pageScope("thread", {
    at: () => open,
    rows: [
      {
        id: "probe.placed",
        title: "Act",
        keys: ["F8"],
        touch: false,
        run: () => ran++,
      },
    ],
  });
  const press = () =>
    dispatchKey(new window.KeyboardEvent("keydown", { key: "F8", cancelable: true }));
  const reached = () => reachingNow().commands.has("probe.placed");
  // A view following the command's keys hears the state no atom holds from the frame.
  const view = Atom.make((get) => commandKeysNow(get, "probe.placed"));
  const stop = registry.mount(view);
  try {
    reflectFirstScopes();
    reflectKeys();
    press();
    assert.equal(reached(), true);
    open = false;
    press();
    assert.equal(reached(), false);
    paintCoreControls(paintedReaching());
    assert.deepEqual(registry.get(view), []);
    open = true;
    press();
    assert.equal(ran, 2);
  } finally {
    stop();
    remove();
  }
});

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

// A layer stays in the tree it opens in, so a shadow root Leaf stages hears its own, and
// one no one stages, as a web component's own, is heard by nobody. A layer taken out of
// the page, which closes with no event, is let go of as it leaves.
test("a reading of the layers hears a modal in a staged root, and none in a root no one stages", async (t) => {
  const stopHearing = hearLayers(document);
  const outer = document.createElement("div");
  const outerRoot = adoptShadowStage(outer.attachShadow({ mode: "open" }));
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

test("a key reading a box's caret as the key went down reads it again once the key has gone", async (t) => {
  const box = document.createElement("textarea");
  box.value = "hello";
  box.setSelectionRange(5, 5);
  document.body.append(box);
  t.after(() => box.remove());
  keys(box, "Walking", [
    {
      id: "probe.walk",
      title: "Walk",
      keys: ["ArrowUp"],
      when: (get) => {
        fieldCaret(get, box);
        const [start, end] = caretAtKey(get, box) ?? [
          box.selectionStart,
          box.selectionEnd,
        ];
        return start === 0 && end === 0;
      },
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  reflectKeys();
  assert.equal(box.getAttribute("aria-keyshortcuts"), null);
  // The box's own handling of the key moves its caret, and says so.
  box.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, composed: true }),
  );
  box.setSelectionRange(0, 0);
  fieldMoved(box);
  await settled();
  reflectKeys();
  assert.equal(box.getAttribute("aria-keyshortcuts"), "ArrowUp");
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
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, composed: true }),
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

test("a frame that paints the keys it last painted wakes no view of a command's keys", () => {
  let reads = 0;
  const view = Atom.make((get) => {
    reads += 1;
    return commandKeysNow(get, "probe.unreached");
  });
  const stop = registry.subscribe(view, () => {});
  try {
    paintCoreControls(paintedReaching());
    const after = reads;
    paintCoreControls(paintedReaching());
    paintCoreControls(paintedReaching());
    assert.equal(reads, after);
  } finally {
    stop();
  }
});

test("a focused control's scope stated again with its Escape writes nothing", async (t) => {
  mountRepaint([
    reflectFirstScopes,
    () => paintCoreControls(paintedReaching()),
    reflectKeys,
  ]);
  const { owner, button } = placed();
  t.after(() => {
    mountRepaint([]);
    owner.remove();
  });
  // A held board card's grip states its rows again on each draw that changes its face:
  // new row objects for the same commands.
  const rows = (title) => [
    { id: "probe.drop", title, keys: ["F9"], run: () => {} },
    { id: "probe.cancel", title: "Cancel", keys: ["Escape"], run: () => {} },
  ];
  keys(button, "Held", rows("Drop"));
  button.focus();
  for (let turn = 0; turn < 3; turn++) await frame();
  assert.equal(button.getAttribute("aria-keyshortcuts"), "F9 Escape");
  const writes = [];
  const watch = new MutationObserver((records) =>
    writes.push(...records.map((record) => record.attributeName)),
  );
  watch.observe(button, { attributes: true, attributeFilter: ["aria-keyshortcuts"] });
  keys(button, "Held", rows("Drop it"));
  for (let turn = 0; turn < 3; turn++) await frame();
  await settled();
  watch.disconnect();
  assert.deepEqual(writes, []);
});

test("a reading of Escape follows a step that joins its ladder or leaves it", async () => {
  const { BACK_OUT, pageRung } = await import("/runtime/dom/keyboard/register.js");
  const reading = Atom.make((get) => BACK_OUT.when(get));
  const stop = registry.subscribe(reading, () => {});
  try {
    const before = registry.get(reading);
    const remove = pageRung("draw mode", () => ({
      title: "Leave probe",
      out: () => {},
    }));
    assert.equal(registry.get(reading), true);
    remove();
    assert.equal(registry.get(reading), before);
  } finally {
    stop();
  }
});

test("a withdrawal whose reading of the element throws is reported, and stands", async () => {
  const { standKeys } = await import("/runtime/dom/keyboard/scopes.js");
  const { owner } = placed();
  let throws = false;
  // Another scope on the element, projected there, whose reading fails.
  const projector = Symbol("failing");
  projectCommandScope(
    owner,
    projector,
    commandScope(
      null,
      [{ id: "probe.failing", title: "Fail", keys: ["F9"], run: () => {} }],
      {
        when: () => {
          if (throws) throw new Error("probe reading failed");
          return true;
        },
      },
    ),
  );
  const withdraw = standKeys(
    owner,
    () => ({
      at: owner,
      title: "Withdrawn",
      rows: [{ id: "probe.withdrawn", title: "Act", keys: ["F10"], run: () => {} }],
    }),
    () => {},
  );
  reflectFirstScopes();
  reflectKeys();
  reported.length = 0;
  throws = true;
  try {
    assert.doesNotThrow(withdraw);
    assert.deepEqual(reported, ["probe reading failed"]);
  } finally {
    throws = false;
    projectCommandScope(owner, projector, null);
    owner.remove();
  }
});

test("a frame that painted the keys paints them again when a page row it read moves, which no element reflects", async () => {
  const { pageScope } = await import("/runtime/dom/keyboard/register.js");
  const open = createStateAtom(true);
  const remove = pageScope("thread", {
    at: (get) => get(open.atom),
    rows: [
      {
        id: "probe.followed",
        title: "Act",
        keys: ["F11"],
        touch: false,
        run: () => {},
      },
    ],
  });
  let paints = 0;
  mountRepaint([
    () => {
      paints += 1;
      paintCoreControls(paintedReaching());
    },
  ]);
  try {
    paintKeys();
    await frame();
    assert.equal(paintedReaching().commands.has("probe.followed"), true);
    const before = paints;
    open.set(false);
    await frame();
    await frame();
    assert.ok(paints > before, "the row's move asked for a frame");
  } finally {
    mountRepaint([]);
    remove();
    open.dispose();
  }
});
