/* A native command control retains one activation across attachment and DOM lifetimes. */
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import {
  commandScope,
  commandsUnread,
  commandsWithin,
  projectCommandScope,
  keys,
  paintKeys,
  reflectFirstScopes,
  reflectKeys,
} from "../../browser/runtime/dom/keyboard/scopes.js";
import {
  controlKeys,
  paintCoreControls,
  saying,
} from "../../browser/runtime/dom/keyboard/control-keys.js";
import { liveEl } from "../../browser/runtime/transport/notifications.js";
import {
  activeRows,
  commandAvailable,
  commandEntries,
  commandReady,
  answers as bindingAnswers,
  canonicalBinding,
  decisionControls,
  savedReadingSettled,
  setQuickShortcuts,
} from "../../browser/runtime/dom/keyboard/bindings.js";
import {
  activeCommandBinding,
  availableCommandRoutes,
  dispatchKey,
  executeCommand,
} from "../../browser/runtime/dom/keyboard/dispatch.js";
import { coarsePointer } from "../../browser/runtime/base/pointer.js";
import { applicationState } from "../../browser/runtime/state/semantic-state.js";
import { focused } from "../../browser/runtime/dom/focus.js";
import { adoptShadowStage } from "../../browser/runtime/dom/shadow-stage.js";
import { scrolling, watchOwner } from "../../browser/runtime/dom/arrivals.js";
import { mountRepaint, repaint } from "../../browser/runtime/dom/repaint.js";
import { nextRender } from "../../browser/runtime/lib/frame-pass.js";
import { signal } from "/vendor/signals-core.js";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { createStateAtom, readAtom } from "../../browser/runtime/base/state-atom.js";

// Ordinary control tests begin with saved input available; startup tests withhold it.
beforeEach(() => applicationState.setPhase("ready"));

test("saved-reading commands retain their key until their input is known", async () => {
  const { applicationState, readApplication } =
    await import("../../browser/runtime/state/semantic-state.js");
  const phase = readApplication().phase;
  const owner = document.createElement("button");
  document.body.append(owner);
  const row = {
    id: "readiness.saved-version",
    ready: savedReadingSettled,
    contextKeys: ["1"],
    title: "Open saved version",
    keys: ["Shift+v"],
    when: () => readApplication().phase === "ready",
    run: () => {},
  };
  keys(owner, "Saved version", [row], { when: row.when, ready: savedReadingSettled });
  owner.focus();
  const press = () =>
    new window.KeyboardEvent("keydown", {
      key: "V",
      shiftKey: true,
      cancelable: true,
    });
  try {
    applicationState.setPhase("waiting");
    document.body.setAttribute("data-lf-presented", "1");
    assert.equal(commandReady(readAtom, row), false);
    assert.deepEqual(commandEntries(readAtom, row), []);
    assert.equal(dispatchKey(press()), false);
    assert.equal(dispatchKey(new window.KeyboardEvent("keydown", { key: "1" })), false);
    applicationState.setPhase("offline");
    assert.equal(commandReady(readAtom, row), true);
    assert.deepEqual(commandEntries(readAtom, row), []);
    applicationState.setPhase("ready");
    document.body.removeAttribute("data-lf-presented");
    assert.equal(commandReady(readAtom, row), true);
  } finally {
    applicationState.setPhase(phase);
    document.body.removeAttribute("data-lf-presented");
    owner.remove();
  }
});

test("unavailable alternatives stay off the command line until they are live", () => {
  const rows = [
    {
      id: "readiness.first",
      title: "First",
      keys: ["x"],
      ready: savedReadingSettled,
      when: () => true,
    },
    {
      id: "readiness.second",
      title: "Second",
      keys: ["x"],
      ready: savedReadingSettled,
      when: () => false,
    },
  ];
  applicationState.setPhase("waiting");
  assert.deepEqual(activeRows(readAtom, rows), []);
  applicationState.setPhase("ready");
  assert.deepEqual(activeRows(readAtom, rows), [rows[0]]);
  rows[1].when = () => true;
  assert.throws(() => activeRows(readAtom, rows), /two live meanings/);
});

test("unread command input defers its key without promising a native action", () => {
  const owner = document.createElement("section");
  const control = document.createElement("button");
  owner.append(control);
  document.body.append(owner);
  // The input and the capability, as atoms the row reads through `get`.
  const ready = createStateAtom(false);
  const available = createStateAtom(false);
  let runs = 0;
  const row = {
    id: "readiness.apply",
    title: "Apply",
    keys: ["x"],
    control,
    ready: (get) => get(ready.atom),
    when: (get) => get(available.atom),
    run: () => runs++,
  };
  keys(owner, commandScope("Readiness", [row]));
  control.focus();
  const press = () =>
    new window.KeyboardEvent("keydown", { key: "x", cancelable: true });
  try {
    assert.equal(commandReady(readAtom, row), false);
    assert.equal(commandAvailable(readAtom, row), false);
    assert.equal(dispatchKey(press()), false);
    control.click();
    assert.equal(runs, 0);
    ready.set(true);
    assert.equal(commandReady(readAtom, row), true);
    assert.equal(commandAvailable(readAtom, row), false);
    available.set(true);
    assert.equal(commandAvailable(readAtom, row), true);
    dispatchKey(press());
    assert.equal(runs, 1);
  } finally {
    owner.remove();
    ready.dispose();
    available.dispose();
  }
});

test("a document-ready scope retains commands whose own input needs saved state", () => {
  const owner = document.createElement("button");
  document.body.append(owner);
  const runs = [];
  const local = {
    id: "readiness.local-search",
    title: "Find local thread",
    keys: ["a"],
    run: () => runs.push("local"),
  };
  const saved = {
    id: "readiness.saved-filter",
    title: "Filter threads waiting on you",
    keys: ["w"],
    ready: savedReadingSettled,
    when: savedReadingSettled,
    run: () => runs.push("saved"),
  };
  keys(owner, commandScope("Local threads", [local, saved], { ready: () => true }));
  owner.focus();
  const press = (key) => new window.KeyboardEvent("keydown", { key, cancelable: true });
  try {
    applicationState.setPhase("waiting");
    assert.equal(commandReady(readAtom, local), true);
    assert.equal(commandReady(readAtom, saved), false);
    dispatchKey(press("a"));
    assert.equal(dispatchKey(press("w")), false);
    assert.deepEqual(runs, ["local"]);
    applicationState.setPhase("ready");
    assert.equal(commandReady(readAtom, saved), true);
    dispatchKey(press("w"));
    assert.deepEqual(runs, ["local", "saved"]);
  } finally {
    owner.remove();
  }
});

test("mixed routes and their context aliases retain each Decision's readiness", async () => {
  const { applicationState } =
    await import("../../browser/runtime/state/semantic-state.js");
  const phase = applicationState.read().phase;
  const owner = document.createElement("section");
  const decision = document.createElement("button");
  const inspect = document.createElement("button");
  owner.append(decision, inspect);
  document.body.append(owner);
  const runs = [];
  const row = {
    id: "readiness.mixed",
    title: "Mixed commands",
    keys: ["x", "y"],
    routes: [
      {
        id: "readiness.decide",
        title: "Decide",
        binding: "x",
        contextKeys: ["1"],
        decision: true,
        control: decision,
      },
      {
        id: "readiness.inspect",
        title: "Inspect",
        binding: "y",
        contextKeys: ["2"],
        control: inspect,
      },
    ],
    runKey: (binding) => runs.push(binding),
  };
  keys(owner, commandScope("Mixed readiness", [row], { ready: () => true }));
  const press = (key) => new window.KeyboardEvent("keydown", { key, cancelable: true });
  try {
    applicationState.setPhase("waiting");
    decision.focus();
    reflectFirstScopes();
    for (const key of ["x", "1"]) {
      assert.equal(dispatchKey(press(key)), false, key);
    }
    decision.click();
    assert.deepEqual(runs, []);
    for (const key of ["y", "2"]) {
      assert.equal(dispatchKey(press(key)), true, key);
    }
    assert.deepEqual(runs, ["y", "y"]);
    applicationState.setPhase("ready");
    paintKeys();
    reflectKeys();
    for (const key of ["x", "1"]) {
      assert.equal(dispatchKey(press(key)), true, key);
    }
    decision.click();
    assert.deepEqual(runs, ["y", "y", "x", "x", "x"]);
  } finally {
    applicationState.setPhase(phase);
    owner.remove();
  }
});

test("quick shortcuts withdraw character routes while native commands and modified keys remain", () => {
  const owner = document.createElement("section");
  const character = document.createElement("button");
  const modified = document.createElement("button");
  owner.append(character, modified);
  document.body.append(owner);
  let runs = 0;
  keys(
    character,
    commandScope("Character action", [
      {
        id: "preference.character",
        title: "Run character action",
        keys: ["a", "Shift+a", "1", "?"],
        control: character,
        run: () => runs++,
      },
    ]),
  );
  keys(
    modified,
    commandScope("Modified action", [
      {
        id: "preference.modified",
        title: "Run modified action",
        keys: ["Mod+a", "Alt+a", "Shift+ArrowLeft", "Enter", " "],
        control: modified,
        run: () => runs++,
      },
    ]),
  );
  try {
    reflectFirstScopes();
    assert.equal(character.getAttribute("aria-keyshortcuts"), "a Shift+a 1 ?");
    setQuickShortcuts(false);
    paintKeys();
    reflectKeys();
    assert.equal(character.getAttribute("aria-keyshortcuts"), null);
    assert.equal(character.disabled, false);
    assert.equal(
      modified.getAttribute("aria-keyshortcuts"),
      "Meta+a Control+a Alt+a Shift+ArrowLeft Enter Space",
    );
    character.click();
    modified.click();
    assert.equal(runs, 2);
    setQuickShortcuts(true);
    paintKeys();
    reflectKeys();
    assert.equal(character.getAttribute("aria-keyshortcuts"), "a Shift+a 1 ?");
  } finally {
    setQuickShortcuts(true);
    owner.remove();
  }
});

test("a command owns its native button across availability, replacement and reconnection", () => {
  const owner = document.createElement("section");
  let control = document.createElement("button");
  owner.append(control);
  document.body.append(owner);
  let available = true;
  let count = 0;
  const scope = commandScope("Probe commands", [
    {
      id: "probe.apply",
      title: "Apply",
      keys: ["x"],
      control: () => control,
      when: () => available,
      run: () => count++,
    },
  ]);
  keys(owner, scope);
  reflectFirstScopes();
  control.click();
  assert.equal(count, 1);
  available = false;
  paintKeys();
  reflectKeys();
  assert.equal(control.getAttribute("aria-disabled"), "true");
  assert.equal(control.disabled, false);
  control.click();
  assert.equal(count, 1);
  available = true;
  paintKeys();
  reflectKeys();
  assert.equal(control.disabled, false);
  const previous = control;
  control = document.createElement("button");
  previous.replaceWith(control);
  paintKeys();
  reflectKeys();
  previous.click();
  control.click();
  assert.equal(count, 2);
  owner.remove();
  control.click();
  assert.equal(count, 2);
  document.body.append(owner);
  keys(owner, scope);
  reflectFirstScopes();
  control.click();
  assert.equal(count, 3);
  available = false;
  paintKeys();
  reflectKeys();
  assert.equal(control.getAttribute("aria-disabled"), "true");
  assert.equal(control.disabled, false);
  keys(owner, "Replacement", [
    { id: "probe.other", title: "Other", keys: ["x"], run: () => (count += 10) },
  ]);
  reflectFirstScopes();
  assert.equal(control.disabled, false);
  assert.equal(control.getAttribute("aria-keyshortcuts"), null);
  control.click();
  assert.equal(count, 3);
  owner.remove();
});

// A new thread card's Resolve, focused and pressed by a key in the same task, would do
// nothing if only a paint wired it.
test("a button declared on itself activates before its declaration is painted", () => {
  const control = document.createElement("button");
  document.body.append(control);
  let count = 0;
  keys(control, "Probe commands", [
    { id: "probe.press", title: "Press", keys: ["Enter"], control, run: () => count++ },
  ]);
  control.click();
  assert.equal(count, 1);
  control.remove();
});

// A button standing in chrome can belong to a scope projected onto another element,
// which a widget can stage after the page's last paint.
test("a button a projected scope names activates before its declaration is painted", () => {
  const owner = document.createElement("div");
  const control = document.createElement("button");
  document.body.append(owner, control);
  let count = 0;
  const scope = commandScope("Probe projection", [
    {
      id: "probe.projected-press",
      title: "Press",
      keys: [" "],
      control,
      run: () => count++,
    },
  ]);
  projectCommandScope(owner, "probe", scope);
  control.click();
  assert.equal(count, 1);
  projectCommandScope(owner, "probe", null);
  owner.remove();
  control.remove();
});

// A widget that withdraws its keys and repaints the whole register in the same task
// would leave its button running the withdrawn command if the full paint read only the
// elements still declaring, which the withdrawn one has already left.
test("a withdrawn command leaves its button even when a full paint follows", () => {
  const owner = document.createElement("section");
  const control = document.createElement("button");
  owner.append(control);
  document.body.append(owner);
  let count = 0;
  owner.lfCommands = {
    title: "Withdrawn",
    rows: [
      { id: "probe.withdrawn", title: "Act", keys: ["x"], control, run: () => count++ },
    ],
  };
  owner.dispatchEvent(
    new CustomEvent("lf-commands", { bubbles: true, composed: true }),
  );
  reflectFirstScopes();
  try {
    control.click();
    assert.equal(count, 1);
    owner.lfCommands = null;
    owner.dispatchEvent(
      new CustomEvent("lf-commands", { bubbles: true, composed: true }),
    );
    paintKeys();
    reflectKeys();
    control.click();
    assert.equal(count, 1);
  } finally {
    owner.remove();
  }
});

/** A host whose open shadow tree holds `inner` around one slot of `name`. */
function slottedHost(name = "", inner = document.createElement("div")) {
  const host = document.createElement("div");
  const slot = document.createElement("slot");
  if (name) slot.name = name;
  inner.append(slot);
  host.attachShadow({ mode: "open" }).append(inner);
  return { host, inner, slot };
}

// Each slotted host is both its parent's child and its slot's assigned element: a walk
// taking both steps would visit the innermost host once per path, doubling with each
// level.
test("the scopes inside a widget are found once each, however deep its slots nest", () => {
  const depth = 16;
  const { host: outer } = slottedHost();
  let parent = outer;
  const controls = [];
  for (let level = 0; level < depth; level++) {
    const { host } = slottedHost();
    const control = document.createElement("button");
    host.append(control);
    keys(control, null, [
      { id: `probe.nested${level}`, title: "Act", keys: ["Alt+1"], run: () => {} },
    ]);
    controls.push(control);
    parent.append(host);
    parent = host;
  }
  document.body.append(outer);
  const slotReads = { count: 0 };
  const read = window.HTMLSlotElement.prototype.assignedNodes;
  window.HTMLSlotElement.prototype.assignedNodes = function (...args) {
    slotReads.count++;
    return read.apply(this, args);
  };
  try {
    assert.deepEqual(
      commandsWithin(readAtom, outer).map(({ row }) => row.id),
      controls.map((_, level) => `probe.nested${level}`),
    );
    // At most one reading of each slot's assignment.
    assert.ok(slotReads.count <= depth + 1, `${slotReads.count} slot readings`);
  } finally {
    window.HTMLSlotElement.prototype.assignedNodes = read;
    outer.remove();
  }
});

// A named slot forwarded into an inner component's slot renders inside that slot, so a
// scope standing on the forwarded slot is inside the inner component, as the climb
// through `renderedParent` finds it.
test("a scope on a slot forwarded into another component stands inside it", () => {
  const { host: outer, inner: outerTree } = slottedHost();
  const { host: component, inner: componentTree } = slottedHost("forwarded");
  const forwarded = document.createElement("slot");
  forwarded.name = "outer";
  forwarded.slot = "forwarded";
  component.append(forwarded);
  outerTree.append(component);
  const item = document.createElement("span");
  item.slot = "outer";
  outer.append(item);
  document.body.append(outer);
  keys(forwarded, null, [
    { id: "probe.forwarded", title: "Act", keys: ["Alt+2"], run: () => {} },
  ]);
  keys(item, null, [
    { id: "probe.item", title: "Act", keys: ["Alt+3"], run: () => {} },
  ]);
  try {
    assert.deepEqual(
      commandsWithin(readAtom, componentTree).map(({ row }) => row.id),
      ["probe.forwarded", "probe.item"],
    );
  } finally {
    outer.remove();
  }
});

// A slot a script fills by hand renders what it was given, as a named one does.
test("a child assigned to a slot by hand stands inside that slot", () => {
  const host = document.createElement("div");
  const tree = host.attachShadow({ mode: "open", slotAssignment: "manual" });
  const wrapper = document.createElement("div");
  const slot = document.createElement("slot");
  wrapper.append(slot);
  tree.append(wrapper);
  const child = document.createElement("span");
  host.append(child);
  slot.assign(child);
  document.body.append(host);
  keys(child, null, [
    { id: "probe.assigned", title: "Act", keys: ["Alt+5"], run: () => {} },
  ]);
  try {
    assert.equal(child.assignedSlot, slot);
    assert.deepEqual(
      commandsWithin(readAtom, wrapper).map(({ row }) => row.id),
      ["probe.assigned"],
    );
  } finally {
    host.remove();
  }
});

// A route and the key it binds can move with the owner's state. The button presses the
// route its command names now, as its shortcut says, and a control named by a computed
// value moves with it.
test("a button runs the route and control its command names now", () => {
  const owner = document.createElement("section");
  const [first, second] = [0, 1].map(() => document.createElement("button"));
  owner.append(first, second);
  document.body.append(owner);
  const key = createStateAtom("x");
  const control = createStateAtom(first);
  const pressed = [];
  keys(owner, "Moving", [
    {
      id: "probe.moving",
      title: "Act",
      keys: (get) => [get(key.atom)],
      routes: (get) => [
        { id: "probe.moving-route", title: "Act", binding: get(key.atom) },
      ],
      control: (get) => get(control.atom),
      runKey: (binding) => pressed.push(binding),
    },
  ]);
  reflectFirstScopes();
  try {
    first.click();
    key.set("y");
    reflectKeys();
    first.click();
    assert.deepEqual(pressed, ["x", "y"]);
    control.set(second);
    reflectKeys();
    second.click();
    first.click();
    assert.deepEqual(pressed, ["x", "y", "y"]);
  } finally {
    owner.remove();
  }
});

// A gesture says which command it ran once its run has ended, in the words the command
// had as it started, since its run may change them: a command that travels says so, and
// a click carries no key.
test("a click on a command's control says the command ran, in the words it started with", () => {
  const owner = document.createElement("section");
  const button = document.createElement("button");
  owner.append(button);
  document.body.append(owner);
  const heard = [];
  const hear = (/** @type {Event} */ event) =>
    heard.push(/** @type {CustomEvent} */ (event).detail);
  document.addEventListener("lf-command-invoked", hear);
  let there = false;
  keys(owner, "Travelling", [
    {
      id: "probe.travel",
      title: () => (there ? "Come back" : "Go there"),
      keys: ["t"],
      travels: true,
      control: button,
      run: () => {
        there = true;
        heard.push("ran");
      },
    },
  ]);
  reflectFirstScopes();
  try {
    button.click();
    const [ran, said] = heard;
    assert.equal(ran, "ran");
    assert.deepEqual(said, {
      id: "probe.travel",
      binding: undefined,
      title: "Go there",
      description: "",
      travels: true,
    });
  } finally {
    document.removeEventListener("lf-command-invoked", hear);
    owner.remove();
  }
});

// A command run through another, as by a key that presses a button another row runs or
// by a row whose run presses it, as the command reference runs the command it lists, is
// one gesture: it says once that the inner command ran, under the key the user pressed,
// and that it travelled where any step does.
test("a key that runs a command through another says once that the inner one ran", () => {
  const owner = document.createElement("section");
  owner.tabIndex = -1;
  const button = document.createElement("button");
  owner.append(button);
  document.body.append(owner);
  const heard = [];
  const hear = (/** @type {Event} */ event) => {
    const { id, binding, travels } = /** @type {CustomEvent} */ (event).detail;
    heard.push(`${id} ${binding}${travels ? " travels" : ""}`);
  };
  document.addEventListener("lf-command-invoked", hear);
  keys(owner, "Through", [
    {
      id: "probe.inner",
      title: "Inner",
      keys: ["i"],
      control: button,
      run: () => heard.push("ran"),
    },
    { id: "probe.alias", title: "Alias", keys: ["a"], control: button },
    {
      id: "probe.outer",
      title: "Outer",
      keys: ["u"],
      travels: true,
      run: () => button.click(),
    },
  ]);
  reflectFirstScopes();
  const press = (key) =>
    dispatchKey(new window.KeyboardEvent("keydown", { key, cancelable: true }));
  try {
    owner.focus();
    press("a");
    press("u");
    assert.deepEqual(heard, ["ran", "probe.inner a", "ran", "probe.inner u travels"]);
  } finally {
    document.removeEventListener("lf-command-invoked", hear);
    owner.remove();
  }
});

// A key on a row naming a button whose own view hears its press says the row ran,
// once, under that key and in the words the row had as the key ran it, while the button
// is drawn available. A pointer's press of such a button says nothing, as the view runs
// it, and Leaf writes nothing on the button.
test("a key or pointer press on a button its view hears says its row ran with its pre-press title", () => {
  const owner = document.createElement("section");
  owner.tabIndex = -1;
  const viewed = document.createElement("button");
  owner.append(viewed);
  document.body.append(owner);
  const heard = [];
  const hear = (/** @type {Event} */ event) => {
    const { id, binding, title } = /** @type {CustomEvent} */ (event).detail;
    heard.push(`${id} ${binding} ${title}`);
  };
  let open = false;
  viewed.addEventListener("click", () => {
    heard.push("view heard");
    open = !open;
  });
  document.addEventListener("lf-command-invoked", hear);
  keys(owner, "Viewed", [
    {
      id: "probe.viewed",
      title: () => (open ? "close" : "open"),
      keys: ["v"],
      control: viewed,
    },
  ]);
  reflectFirstScopes();
  const press = () =>
    dispatchKey(new window.KeyboardEvent("keydown", { key: "v", cancelable: true }));
  try {
    owner.focus();
    press();
    viewed.click();
    assert.deepEqual(heard, [
      "view heard",
      "probe.viewed v open",
      "view heard",
      "probe.viewed undefined close",
    ]);
    heard.length = 0;
    viewed.setAttribute("aria-disabled", "true");
    press();
    viewed.click();
    assert.deepEqual(heard, ["view heard"]);
    viewed.removeAttribute("aria-disabled");
    assert.deepEqual([...viewed.attributes], []);
  } finally {
    document.removeEventListener("lf-command-invoked", hear);
    owner.remove();
  }
});

test("a pointer press on a view-handled button emits travels, skips guarded taps, and never double-counts invoke", () => {
  const owner = document.createElement("section");
  owner.tabIndex = -1;
  const travel = document.createElement("button");
  const guarded = document.createElement("button");
  const inner = document.createElement("button");
  owner.append(travel, guarded, inner);
  document.body.append(owner);
  /** @type {Array<{id: string, binding: string | undefined, travels: boolean}>} */
  const heard = [];
  const hear = (/** @type {Event} */ event) => {
    const { id, binding, travels } = /** @type {CustomEvent} */ (event).detail;
    heard.push({ id, binding, travels });
  };
  const guard = (/** @type {Event} */ event) => {
    if (event.composedPath().includes(guarded)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  inner.addEventListener("click", () => executeCommand("probe.inner-run"));
  document.addEventListener("click", guard, { capture: true });
  document.addEventListener("lf-command-invoked", hear);
  keys(owner, "Pointer", [
    { id: "probe.travel", title: "Jump", travels: true, control: travel },
    { id: "probe.guarded", title: "Guarded", control: guarded },
    { id: "probe.inner", title: "Inner", control: inner },
    { id: "probe.inner-run", title: "Inner run", run: () => {} },
  ]);
  reflectFirstScopes();
  try {
    owner.focus();
    travel.click();
    guarded.click();
    inner.click();
    assert.deepEqual(heard, [
      { id: "probe.travel", binding: undefined, travels: true },
      { id: "probe.inner-run", binding: undefined, travels: false },
    ]);
  } finally {
    document.removeEventListener("click", guard, { capture: true });
    document.removeEventListener("lf-command-invoked", hear);
    owner.remove();
  }
});

// A key that only presses a button makes the button's press, which decides whether
// its command runs and says so: a press the command refuses neither runs nor says it
// ran, and one it takes runs whatever the button last painted.
test("a key on a button whose command is unavailable neither runs nor says it ran", () => {
  const owner = document.createElement("section");
  owner.tabIndex = -1;
  const button = document.createElement("button");
  owner.append(button);
  document.body.append(owner);
  const heard = [];
  const hear = (/** @type {Event} */ event) =>
    heard.push(/** @type {CustomEvent} */ (event).detail.id);
  document.addEventListener("lf-command-invoked", hear);
  let live = true;
  keys(owner, "Refused", [
    {
      id: "probe.own",
      title: "Own",
      keys: ["o"],
      control: button,
      when: () => live,
      run: () => heard.push("ran"),
    },
    { id: "probe.alias", title: "Alias", keys: ["a"], control: button },
  ]);
  reflectFirstScopes();
  const press = () =>
    dispatchKey(new window.KeyboardEvent("keydown", { key: "a", cancelable: true }));
  try {
    owner.focus();
    live = false;
    press();
    assert.deepEqual(heard, []);
    reflectFirstScopes();
    live = true;
    press();
    assert.deepEqual(heard, ["ran", "probe.own"]);
  } finally {
    document.removeEventListener("lf-command-invoked", hear);
    owner.remove();
  }
});

// A button declared and pressed by its key in one task, before any paint, runs and says
// so, as a click on it would.
test("a key that presses a newly declared button runs its command before any paint", () => {
  const owner = document.createElement("section");
  owner.tabIndex = -1;
  const button = document.createElement("button");
  owner.append(button);
  document.body.append(owner);
  reflectFirstScopes();
  const heard = [];
  const hear = (/** @type {Event} */ event) => {
    const { id, binding } = /** @type {CustomEvent} */ (event).detail;
    heard.push(`${id} ${binding}`);
  };
  document.addEventListener("lf-command-invoked", hear);
  try {
    owner.focus();
    keys(owner, "Fresh", [
      {
        id: "probe.fresh",
        title: "Fresh",
        keys: ["f"],
        control: button,
        run: () => heard.push("ran"),
      },
      { id: "probe.fresh-key", title: "Press", keys: ["a"], control: button },
    ]);
    dispatchKey(new window.KeyboardEvent("keydown", { key: "a", cancelable: true }));
    assert.deepEqual(heard, ["ran", "probe.fresh a"]);
  } finally {
    document.removeEventListener("lf-command-invoked", hear);
    owner.remove();
  }
});

// The record names the key the user pressed, and none where they pressed none, as a
// pick from the command reference runs a command without its key.
test("a command run from the reference names no key", () => {
  const owner = document.createElement("section");
  owner.tabIndex = -1;
  document.body.append(owner);
  const heard = [];
  const hear = (/** @type {Event} */ event) => {
    const { id, binding } = /** @type {CustomEvent} */ (event).detail;
    heard.push(`${id} ${binding}`);
  };
  document.addEventListener("lf-command-invoked", hear);
  keys(owner, "Picked", [
    { id: "probe.picked", title: "Picked", keys: ["p"], run: () => heard.push("ran") },
  ]);
  reflectFirstScopes();
  try {
    owner.focus();
    executeCommand("probe.picked");
    dispatchKey(new window.KeyboardEvent("keydown", { key: "p", cancelable: true }));
    assert.deepEqual(heard, ["ran", "probe.picked undefined", "ran", "probe.picked p"]);
  } finally {
    document.removeEventListener("lf-command-invoked", hear);
    owner.remove();
  }
});

// A section naming a button outside it, then taken out of the page, leaves the button as
// it found it: neither the section's unavailable command nor its refusal stays on it,
// though no paint reaches the button.
test("a button outside a removed owner lets the owner's command go", async () => {
  const parent = document.createElement("div");
  const owner = document.createElement("section");
  const control = document.createElement("button");
  parent.append(owner);
  document.body.append(parent, control);
  keys(owner, "Beside", [
    {
      id: "probe.beside",
      title: "Act",
      keys: ["x"],
      control,
      when: () => false,
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  try {
    assert.equal(control.getAttribute("aria-disabled"), "true");
    owner.remove();
    // The page reads the departure as it reads any mutation, after the script.
    await new Promise((resolve) => setTimeout(resolve));
    control.focus();
    reflectKeys();
    assert.equal(control.getAttribute("aria-disabled"), null);
  } finally {
    parent.remove();
    control.remove();
  }
});

// A declaration replaced in the same task as the press answers that press: the press
// reads the reading the replacement bumped, not one the frame has yet to take.
test("a press runs the command declared in its own task", () => {
  const owner = document.createElement("section");
  const control = document.createElement("button");
  owner.append(control);
  document.body.append(owner);
  const pressed = [];
  /** @param {string} name */
  const declare = (name) =>
    keys(owner, "Replaced", [
      {
        id: "probe.replaced",
        title: "Act",
        keys: ["x"],
        control,
        run: () => pressed.push(name),
      },
    ]);
  declare("first");
  reflectFirstScopes();
  try {
    declare("second");
    control.click();
    assert.deepEqual(pressed, ["second"]);
  } finally {
    owner.remove();
  }
});

// A widget may keep its controls in a closed shadow tree it makes a stage, which no host
// answers through `shadowRoot`: the climb out of it reaches the host, and so does the
// walk down, whether the scope was declared before or after it entered the tree.
test("a scope inside a closed stage stands inside its host", () => {
  const host = document.createElement("div");
  const tree = adoptShadowStage(host.attachShadow({ mode: "closed" }));
  const before = document.createElement("button");
  const after = document.createElement("button");
  keys(before, null, [
    { id: "probe.before", title: "Act", keys: ["Alt+3"], run: () => {} },
  ]);
  tree.append(before, after);
  keys(after, null, [
    { id: "probe.after", title: "Act", keys: ["Alt+4"], run: () => {} },
  ]);
  document.body.append(host);
  try {
    assert.deepEqual(
      commandsWithin(readAtom, host).map(({ row }) => row.id),
      ["probe.before", "probe.after"],
    );
  } finally {
    host.remove();
  }
});

// A source inside a closed stage naming a button outside it leaves the button as it
// found it once its host leaves the page.
test("a button outside a closed stage lets go when the stage's host leaves", async () => {
  const host = document.createElement("div");
  const tree = adoptShadowStage(host.attachShadow({ mode: "closed" }));
  const owner = document.createElement("section");
  const control = document.createElement("button");
  tree.append(owner);
  document.body.append(host, control);
  keys(owner, "Staged", [
    {
      id: "probe.staged",
      title: "Act",
      keys: ["x"],
      control,
      when: () => false,
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  try {
    assert.equal(control.getAttribute("aria-disabled"), "true");
    host.remove();
    await new Promise((resolve) => setTimeout(resolve));
    reflectFirstScopes();
    reflectKeys();
    assert.equal(control.getAttribute("aria-disabled"), null);
  } finally {
    control.remove();
  }
});

// One signal moving one control costs reads in proportion to its source's buttons, not
// to their square: each button reads its own slice of the source's one reading, so a
// source naming four times the buttons costs about four times the reads.
test("a moved control costs its source's size, not a read per sibling button", () => {
  /** @param {number} size */
  const readsFor = (size) => {
    const owner = document.createElement("section");
    const buttons = Array.from({ length: size }, () =>
      document.createElement("button"),
    );
    const spare = document.createElement("button");
    owner.append(...buttons, spare);
    document.body.append(owner);
    const moved = signal(buttons[0]);
    let reads = 0;
    keys(
      owner,
      "Siblings",
      buttons.map((button, index) => ({
        id: `probe.sibling${index}`,
        title: "Act",
        control: () => {
          reads++;
          return index === 0 ? moved.value : button;
        },
        run: () => {},
      })),
    );
    reflectFirstScopes();
    reflectKeys();
    try {
      reads = 0;
      moved.value = spare;
      reflectFirstScopes();
      reflectKeys();
      return reads;
    } finally {
      owner.remove();
    }
  };
  const small = readsFor(16);
  const large = readsFor(64);
  assert.ok(large <= 5 * small, `${small} reads at 16 buttons, ${large} at 64`);
});

// A button whose command waits on its owner's state is held while it waits, and answers
// once the state lets it, whatever repaints the page meanwhile.
test("a button whose command starts unavailable answers once it is available", () => {
  const owner = document.createElement("section");
  const control = document.createElement("button");
  control.disabled = true;
  document.body.append(owner, control);
  const ready = signal(false);
  let count = 0;
  keys(owner, "Waiting", [
    {
      id: "probe.waiting",
      title: "Act",
      keys: ["x"],
      control,
      when: () => ready.value,
      run: () => count++,
    },
  ]);
  reflectFirstScopes();
  try {
    assert.equal(control.getAttribute("aria-disabled"), "true");
    ready.value = true;
    paintKeys();
    reflectFirstScopes();
    reflectKeys();
    assert.equal(control.disabled, false);
    assert.equal(control.getAttribute("aria-disabled"), null);
    control.click();
    assert.equal(count, 1);
  } finally {
    owner.remove();
    control.remove();
  }
});

// A declaration replaced by another naming the same button through a computed control
// leaves the button describing and running the new command.
test("a replaced declaration naming the same button through a getter reads the new one", () => {
  const owner = document.createElement("section");
  const control = document.createElement("button");
  owner.append(control);
  document.body.append(owner);
  const pressed = [];
  /** @param {string} id @param {boolean} available */
  const declare = (id, available) =>
    keys(owner, "Replaced", [
      {
        id,
        title: "Act",
        keys: ["x"],
        control: () => control,
        when: () => available,
        run: () => pressed.push(id),
      },
    ]);
  declare("probe.old", false);
  reflectFirstScopes();
  try {
    assert.equal(control.getAttribute("aria-disabled"), "true");
    declare("probe.new", true);
    reflectFirstScopes();
    reflectKeys();
    assert.equal(control.getAttribute("aria-disabled"), null);
    control.click();
    assert.deepEqual(pressed, ["probe.new"]);
  } finally {
    owner.remove();
  }
});

// A declaration whose control is a query over its own subtree is read again when a
// renderer inside it repaints, so the button the render put there answers.
test("a press runs a command whose control moved onto it in the same task", () => {
  const owner = document.createElement("section");
  const first = document.createElement("button");
  const second = document.createElement("button");
  const other = document.createElement("section");
  document.body.append(owner, first, second, other);
  // Another command holds the second button, so it is wired before the move.
  keys(other, "Other", [
    {
      id: "probe.other",
      title: "Other",
      control: second,
      when: () => false,
      run: () => {},
    },
  ]);
  const target = createStateAtom(first);
  let count = 0;
  keys(owner, "Moving", [
    {
      id: "probe.moving",
      title: "Act",
      keys: ["x"],
      control: (get) => get(target.atom),
      run: () => count++,
    },
  ]);
  reflectFirstScopes();
  reflectKeys();
  try {
    // A press in the same task reads the move.
    target.set(second);
    second.click();
    assert.equal(count, 1);
  } finally {
    owner.remove();
    first.remove();
    second.remove();
    other.remove();
  }
});
test("a press runs the command of an owner put back in the same task", async () => {
  const owner = document.createElement("section");
  const control = document.createElement("button");
  document.body.append(owner, control);
  let count = 0;
  keys(owner, "Returning", [
    { id: "probe.returning", title: "Act", keys: ["x"], control, run: () => count++ },
  ]);
  reflectFirstScopes();
  reflectKeys();
  try {
    owner.remove();
    await new Promise((resolve) => setTimeout(resolve));
    reflectKeys();
    document.body.append(owner);
    control.click();
    assert.equal(count, 1);
  } finally {
    owner.remove();
    control.remove();
  }
});
test("an owner that has left the page is not held by its keys", async () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc");
  const ref = (() => {
    const owner = document.createElement("section");
    document.body.append(owner);
    keys(owner, "Keys only", [
      { id: "probe.keys-only", title: "Act", keys: ["x"], run: () => {} },
    ]);
    reflectFirstScopes();
    reflectKeys();
    owner.remove();
    return new WeakRef(owner);
  })();
  for (let turn = 0; turn < 12 && ref.deref(); turn++) {
    await new Promise((resolve) => setTimeout(resolve));
    reflectFirstScopes();
    reflectKeys();
    collect();
  }
  assert.equal(ref.deref(), undefined);
});
test("a press from an arrival's callback finds an owner put back in the same batch", async () => {
  const owner = document.createElement("section");
  const control = document.createElement("button");
  document.body.append(owner, control);
  let count = 0;
  keys(owner, "Returning", [
    { id: "probe.batch", title: "Act", keys: ["x"], control, run: () => count++ },
  ]);
  reflectFirstScopes();
  reflectKeys();
  const presser = document.createElement("div");
  watchOwner(presser, { connect: () => control.click() });
  try {
    owner.remove();
    await new Promise((resolve) => setTimeout(resolve));
    reflectKeys();
    // One batch puts both back, and the presser's arrival is delivered first.
    document.body.append(presser, owner);
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(count, 1);
  } finally {
    presser.remove();
    owner.remove();
    control.remove();
  }
});
test("a press costs the same after an insertion however many stages stand", () => {
  /** @param {number} size */
  const derefsFor = (size) => {
    const hosts = Array.from({ length: size }, () => {
      const host = document.createElement("div");
      adoptShadowStage(host.attachShadow({ mode: "open" }));
      return host;
    });
    const owner = document.createElement("section");
    const control = document.createElement("button");
    document.body.append(...hosts, owner, control);
    keys(owner, "Stable", [
      { id: "probe.stable", title: "Act", keys: ["x"], control, run: () => {} },
    ]);
    reflectFirstScopes();
    reflectKeys();
    const { deref } = WeakRef.prototype;
    let derefs = 0;
    WeakRef.prototype.deref = function () {
      derefs++;
      return deref.call(this);
    };
    try {
      document.body.append(document.createElement("p"));
      control.click();
      return derefs;
    } finally {
      WeakRef.prototype.deref = deref;
      for (const host of hosts) host.remove();
      owner.remove();
      control.remove();
    }
  };
  const small = derefsFor(8);
  const large = derefsFor(64);
  assert.ok(large <= small, `${small} derefs beside 8 stages, ${large} beside 64`);
});
test("a press runs no arrival's callback", async () => {
  const owner = document.createElement("section");
  const control = document.createElement("button");
  owner.append(control);
  document.body.append(owner);
  keys(owner, "Painted", [
    {
      id: "probe.painted",
      title: "Act",
      keys: ["x"],
      control: () => control,
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  reflectKeys();
  await new Promise((resolve) => setTimeout(resolve));
  const other = document.createElement("div");
  let arrived = 0;
  watchOwner(other, { connect: () => arrived++ });
  try {
    document.body.append(other);
    control.click();
    assert.equal(arrived, 0);
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(arrived, 1);
  } finally {
    other.remove();
    owner.remove();
  }
});
test("a painter projecting an equal command every frame asks for no next frame", async () => {
  const control = document.createElement("button");
  document.body.append(control);
  const projector = Symbol("every frame");
  const project = () =>
    projectCommandScope(
      control,
      projector,
      commandScope(null, [
        {
          id: "probe.local",
          title: "Act",
          keys: ["x"],
          // Fresh, equal routes on every reading.
          routes: () => [
            { id: "probe.local.route", title: "Act here", binding: "x", control },
          ],
          run: () => {},
        },
      ]),
    );
  let frames = 0;
  const frame = () => new Promise((resolve) => nextRender(resolve));
  mountRepaint([
    reflectFirstScopes,
    () => {
      frames++;
      project();
    },
    reflectKeys,
  ]);
  try {
    await frame();
    // One more frame asked for, as any change does.
    paintKeys();
    for (let turn = 0; turn < 3; turn++) await frame();
    const settled = frames;
    for (let turn = 0; turn < 3; turn++) await frame();
    assert.equal(frames, settled);
  } finally {
    mountRepaint([]);
    projectCommandScope(control, projector, null);
    control.remove();
  }
});
test("a button declared before its scope was placed answers once it is", async () => {
  const owner = document.createElement("section");
  const control = document.createElement("button");
  owner.append(control);
  keys(owner, "Early", [
    { id: "probe.early", title: "Act", control, when: () => false, run: () => {} },
  ]);
  reflectFirstScopes();
  reflectKeys();
  document.body.append(owner);
  try {
    await new Promise((resolve) => setTimeout(resolve));
    reflectFirstScopes();
    reflectKeys();
    assert.equal(control.getAttribute("aria-disabled"), "true");
  } finally {
    owner.remove();
  }
});
test("a widget saying its commands changed reads only its own", () => {
  const sources = Array.from({ length: 32 }, () => {
    const owner = document.createElement("section");
    owner.append(document.createElement("button"));
    document.body.append(owner);
    return owner;
  });
  let reads = 0;
  for (const [index, owner] of sources.entries()) {
    owner.lfCommands = {
      title: "Widget",
      rows: [
        {
          id: `probe.widget${index}`,
          title: "Act",
          control: () => {
            if (index) reads++;
            return owner.querySelector("button");
          },
          run: () => {},
        },
      ],
    };
    owner.dispatchEvent(
      new CustomEvent("lf-commands", { bubbles: true, composed: true }),
    );
  }
  reflectFirstScopes();
  reflectKeys();
  try {
    reads = 0;
    sources[0].dispatchEvent(
      new CustomEvent("lf-commands", { bubbles: true, composed: true }),
    );
    reflectFirstScopes();
    reflectKeys();
    assert.equal(reads, 0);
  } finally {
    for (const owner of sources) owner.remove();
  }
});

test("a contribution owns current focus across its controls' shadow roots", async () => {
  const { registerContribution, contributionEntries } =
    await import("../../browser/runtime/features/contributions.js");
  const { trackContributionControl } =
    await import("../../browser/runtime/features/contribution-controls.js");
  const owner = document.createElement("section");
  const control = document.createElement("div");
  const outside = document.createElement("button");
  const inner = document.createElement("button");
  control.attachShadow({ mode: "open" }).append(inner);
  owner.append(control, outside);
  document.body.append(owner);
  const registration = registerContribution({
    key: "shadow-current-location",
    target: owner,
    read: () => ({
      entries: [
        { key: "inspect", label: "Inspect", icon: "check", activation: "inspect" },
      ],
    }),
    activate: () => {},
  });
  const offered = [...contributionEntries()].find((item) => item.target() === owner);
  trackContributionControl(offered, "map", "inspect", control);
  try {
    inner.focus();
    assert.equal(registration.contains(inner), true);
    assert.equal(registration.hasCurrentLocation(), true);
    outside.focus();
    assert.equal(registration.hasCurrentLocation(), false);
  } finally {
    registration.unregister();
    owner.remove();
  }
});

test("a batched contribution focus uses the completed render without publishing again", async () => {
  const { registerContribution, contributionEntries, watchContributions } =
    await import("../../browser/runtime/features/contributions.js");
  const { trackContributionControl } =
    await import("../../browser/runtime/features/contribution-controls.js");
  const owner = document.createElement("section");
  const first = document.createElement("button");
  const second = document.createElement("button");
  owner.append(first, second);
  document.body.append(owner);
  const registration = registerContribution({
    key: "batched-focus",
    target: owner,
    read: () => ({
      entries: ["first", "second"].map((key) => ({
        key,
        label: key,
        icon: "check",
        activation: key,
      })),
    }),
    activate() {},
  });
  const offered = [...contributionEntries()].find((item) => item.target() === owner);
  trackContributionControl(offered, "margin", "first", first);
  trackContributionControl(offered, "margin", "second", second);
  let renders = 0;
  const stop = watchContributions(() => renders++);
  try {
    registration.update({ focus: "first" });
    registration.update({ focus: "second" });
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(document.activeElement, second);
    assert.equal(renders, 1);
  } finally {
    stop();
    registration.unregister();
    owner.remove();
  }
});

// A projected entry invokes the same keyed command as the keyboard route, and says it
// ran as any press of a command's control does.
test("a contribution invokes its declared command and derives refusal from it", async () => {
  const { registerContribution } =
    await import("../../browser/runtime/features/contributions.js");
  const { contributionEntry } =
    await import("../../browser/runtime/features/contribution-controls.js");
  const target = document.createElement("section");
  document.body.append(target);
  let available = true;
  const received = [];
  const scope = commandScope("Projected action", [
    {
      id: "probe.projected",
      title: "Apply",
      keys: ["x"],
      when: () => available,
      runKey: (binding) => received.push(binding),
    },
  ]);
  const cached = contributionEntry({
    key: "apply",
    icon: "check",
    label: "Apply",
    scope,
    activation: "probe.projected",
  });
  const registration = registerContribution({
    key: "projected-command-probe",
    target,
    read: () => ({ entries: [cached] }),
  });
  const control = document.createElement("button");
  target.append(control);
  const said = [];
  const hear = (/** @type {Event} */ event) => {
    const { id, binding } = /** @type {CustomEvent} */ (event).detail;
    said.push(`${id} ${binding}`);
  };
  document.addEventListener("lf-command-invoked", hear);
  assert.equal(
    registration.activate("apply", {
      origin: control,
      surface: "map",
      input: "pointer",
    }),
    true,
  );
  document.removeEventListener("lf-command-invoked", hear);
  assert.deepEqual(received, ["x"]);
  assert.deepEqual(said, ["probe.projected undefined"]);
  available = false;
  paintKeys();
  reflectKeys();
  assert.equal(registration.entry("apply").disabled, true);
  assert.equal(
    registration.activate("apply", {
      origin: control,
      surface: "margin",
      input: "keyboard",
    }),
    false,
  );
  assert.equal(received.length, 1);
  available = true;
  paintKeys();
  reflectKeys();
  assert.equal(registration.entry("apply").disabled, false);
  registration.unregister();
  assert.equal(registration.activate("apply"), false);
  target.remove();
});

// A contribution that projects keys onto its control but runs its press with its own
// activation, not a command it owns, leaves the press to that activation, so a key
// that presses the control says its own row ran, once.
test("a key on a contribution's control it activates itself says its row ran", async () => {
  const { contributionEntry, presentContributionHost } =
    await import("../../browser/runtime/features/contribution-controls.js");
  const owner = document.createElement("section");
  owner.tabIndex = -1;
  const control = document.createElement("button");
  owner.append(control);
  document.body.append(owner);
  let activated = 0;
  control.addEventListener("click", () => (activated += 1));
  presentContributionHost(
    control,
    contributionEntry({
      key: "apply",
      icon: "check",
      label: "Apply",
      scope: commandScope("Projected", [
        { id: "probe.projected-key", title: "Apply", keys: ["x"], run: () => {} },
      ]),
    }),
  );
  keys(owner, "Alias", [{ id: "probe.alias", title: "Apply", keys: ["a"], control }]);
  reflectFirstScopes();
  const said = [];
  const hear = (/** @type {Event} */ event) => {
    const { id, binding } = /** @type {CustomEvent} */ (event).detail;
    said.push(`${id} ${binding}`);
  };
  document.addEventListener("lf-command-invoked", hear);
  try {
    owner.focus();
    dispatchKey(new window.KeyboardEvent("keydown", { key: "a", cancelable: true }));
    assert.equal(activated, 1);
    assert.deepEqual(said, ["probe.alias a"]);
  } finally {
    document.removeEventListener("lf-command-invoked", hear);
    owner.remove();
  }
});

// A button whose command is withdrawn is the view's again at once, before the paint
// that hands it back, so a key that presses it says its own row ran, once.
test("a key on a button whose command was just withdrawn says its row ran", () => {
  const owner = document.createElement("section");
  owner.tabIndex = -1;
  const button = document.createElement("button");
  owner.append(button);
  document.body.append(owner);
  let viewed = 0;
  button.addEventListener("click", () => (viewed += 1));
  const alias = { id: "probe.alias", title: "Alias", keys: ["a"], control: button };
  keys(owner, "Wired", [
    { id: "probe.own", title: "Own", keys: ["o"], control: button, run: () => {} },
    alias,
  ]);
  reflectFirstScopes();
  const said = [];
  const hear = (/** @type {Event} */ event) => {
    const { id, binding } = /** @type {CustomEvent} */ (event).detail;
    said.push(`${id} ${binding}`);
  };
  document.addEventListener("lf-command-invoked", hear);
  try {
    owner.focus();
    keys(owner, "Wired", [alias]);
    dispatchKey(new window.KeyboardEvent("keydown", { key: "a", cancelable: true }));
    assert.equal(viewed, 1);
    assert.deepEqual(said, ["probe.alias a"]);
  } finally {
    document.removeEventListener("lf-command-invoked", hear);
    owner.remove();
  }
});

test("a control lookup during contribution normalization waits for the complete reading", async () => {
  const { registerContribution, watchContributions } =
    await import("../../browser/runtime/features/contributions.js");
  const { contributionEntry } =
    await import("../../browser/runtime/features/contribution-controls.js");
  const target = document.createElement("section");
  document.body.append(target);
  let registration;
  let reading = false;
  let state = "idle";
  const seen = [];
  const scope = commandScope("Reading transaction", [
    {
      id: "probe.reading",
      title: "Apply",
      control: () => registration?.control("apply"),
      run: () => {},
    },
  ]);
  const stop = watchContributions(() => {
    seen.push({ reading, state: registration.entry("apply").state });
  });
  try {
    registration = registerContribution({
      key: "reading-transaction-probe",
      target,
      read: () => {
        reading = true;
        try {
          return {
            state,
            entries: [
              contributionEntry({
                key: "apply",
                icon: "check",
                label: "Apply",
                state,
                scope,
                activation: "probe.reading",
              }),
            ],
          };
        } finally {
          reading = false;
        }
      },
    });
    state = "engaged";
    registration.update();
    await new Promise((resolve) => setTimeout(resolve));
    assert.deepEqual(seen, [{ reading: false, state: "engaged" }]);
  } finally {
    stop();
    registration?.unregister();
    target.remove();
  }
});

test("a shared button selects its live state and context-only routes retain their argument", () => {
  const owner = document.createElement("section");
  const button = document.createElement("button");
  owner.append(button);
  document.body.append(owner);
  let open = false;
  const result = [];
  keys(owner, "Changing control", [
    {
      id: "probe.open",
      title: "Open",
      keys: ["x"],
      control: button,
      when: () => !open,
      run: () => {
        result.push("open");
        open = true;
        paintKeys();
      },
    },
    {
      id: "probe.close",
      title: "Close",
      keys: ["x"],
      control: button,
      when: () => open,
      run: () => {
        result.push("close");
        open = false;
        paintKeys();
      },
    },
  ]);
  reflectFirstScopes();
  button.click();
  reflectKeys();
  button.click();
  assert.deepEqual(result, ["open", "close"]);
  const second = document.createElement("button");
  owner.append(second);
  keys(owner, "Context-only routes", [
    {
      id: "probe.route",
      title: "Route",
      keys: [],
      routes: [
        { id: "probe.first", title: "First", contextKeys: ["1"], control: button },
        { id: "probe.second", title: "Second", contextKeys: ["2"], control: second },
      ],
      runKey: (binding) => result.push(binding),
    },
  ]);
  reflectFirstScopes();
  button.click();
  second.click();
  assert.deepEqual(result, ["open", "close", "1", "2"]);
  owner.remove();
});

// Getter controls are claimed at reflection, so their previous attributes must not
// leave a projected command one reading behind its native source.
test("a getter button and its contribution agree on their first and replacement readings", async () => {
  const { live } = await import("../../browser/runtime/dom/keyboard/bindings.js");
  const { registerContribution } =
    await import("../../browser/runtime/features/contributions.js");
  const { contributionEntry } =
    await import("../../browser/runtime/features/contribution-controls.js");
  const owner = document.createElement("section");
  let source = document.createElement("button");
  source.disabled = true;
  owner.append(source);
  document.body.append(owner);
  let runs = 0;
  const row = {
    id: "probe.getter-reading",
    title: "Apply",
    control: () => source,
    run: () => runs++,
  };
  const scope = commandScope("Getter source", [row]);
  keys(owner, scope);
  const registration = registerContribution({
    key: "getter-reading-probe",
    target: owner,
    read: () => ({
      entries: [
        contributionEntry({
          key: "apply",
          icon: "check",
          label: "Apply",
          activation: row.id,
          scope,
        }),
      ],
    }),
  });
  try {
    const available = () => {
      assert.equal(live(readAtom, row), true);
      assert.equal(source.disabled, false);
      assert.equal(registration.entry("apply").disabled, false);
      assert.equal(registration.activate("apply"), true);
    };
    reflectFirstScopes();
    available();
    const previous = source;
    source = document.createElement("button");
    source.disabled = true;
    source.setAttribute("aria-disabled", "true");
    previous.replaceWith(source);
    paintKeys();
    reflectKeys();
    available();
    assert.equal(runs, 2);
  } finally {
    registration.unregister();
    owner.remove();
  }
});

test("source constraints and derived disabled output share one availability reading", async () => {
  const { live } = await import("../../browser/runtime/dom/keyboard/bindings.js");
  const { registerContribution, contributionEntries } =
    await import("../../browser/runtime/features/contributions.js");
  const { contributionEntry, presentContributionHost, trackContributionControl } =
    await import("../../browser/runtime/features/contribution-controls.js");
  const owner = document.createElement("section");
  const fieldset = document.createElement("fieldset");
  const legend = document.createElement("legend");
  const source = document.createElement("button");
  fieldset.append(legend, source);
  owner.append(fieldset);
  document.body.append(owner);
  let available = true;
  let runs = 0;
  const row = {
    id: "probe.constraints",
    title: "Apply",
    keys: ["x"],
    control: source,
    when: () => available,
    run: () => runs++,
  };
  const scope = commandScope("Source constraints", [row]);
  keys(owner, scope);
  reflectFirstScopes();
  const cached = contributionEntry({
    key: "apply",
    icon: "check",
    label: "Apply",
    activation: row.id,
    scope,
  });
  const registration = registerContribution({
    key: "constraints-probe",
    target: owner,
    read: () => ({ entries: [cached] }),
  });
  const projection = document.createElement("button");
  owner.append(projection);
  trackContributionControl(
    [...contributionEntries()].find((offered) => offered.target() === owner),
    "map",
    "apply",
    projection,
  );
  const refresh = () => {
    paintKeys();
    reflectKeys();
    presentContributionHost(projection, registration.entry("apply"));
  };
  const refused = () => {
    refresh();
    assert.equal(live(readAtom, row), false);
    assert.equal(registration.entry("apply").disabled, true);
    assert.equal(projection.getAttribute("aria-disabled"), "true");
    assert.equal(registration.activate("apply"), false);
  };
  // Owned attributes are presentation, not a second source of command availability.
  source.setAttribute("aria-disabled", "true");
  refresh();
  assert.equal(live(readAtom, row), true);
  assert.equal(source.getAttribute("aria-disabled"), null);
  const input = document.createElement("input");
  owner.append(input);
  row.control = input;
  input.setAttribute("aria-disabled", "true");
  refused();
  input.removeAttribute("aria-disabled");
  row.control = source;
  available = false;
  refused();
  available = true;
  refresh();
  assert.equal(source.disabled, false);
  assert.equal(registration.entry("apply").disabled, false);
  assert.equal(registration.activate("apply"), true);
  fieldset.disabled = true;
  refused();
  legend.append(source);
  refresh();
  assert.equal(live(readAtom, row), true);
  assert.equal(registration.entry("apply").disabled, false);
  assert.equal(registration.activate("apply"), true);
  assert.equal(runs, 2);
  // A declaration may return its generated projected host. Its own stale ARIA paint
  // must not become a new authority that prevents its false-to-true transition.
  row.control = projection;
  available = false;
  refused();
  available = true;
  refresh();
  assert.equal(live(readAtom, row), true);
  assert.equal(registration.entry("apply").disabled, false);
  assert.equal(projection.getAttribute("aria-disabled"), "false");
  registration.unregister();
  projection.setAttribute("aria-disabled", "true");
  assert.equal(live(readAtom, row), false);
  assert.equal(registration.activate("apply"), false);
  owner.remove();
});

test("each contribution publication validates its current activation capability", async () => {
  const { registerContribution } =
    await import("../../browser/runtime/features/contributions.js");
  const target = document.createElement("section");
  document.body.append(target);
  let action = false;
  const registration = registerContribution({
    key: "changing-action-probe",
    target,
    read: () => ({
      entries: [
        {
          key: "changing",
          label: "Changing",
          icon: "check",
          behavior: action ? "action" : "status",
        },
      ],
    }),
  });
  action = true;
  assert.throws(
    () => registration.update(),
    /unscoped contribution action needs an activate function/,
  );
  assert.equal(registration.entry("changing").behavior, "status");
  registration.unregister();
  target.remove();
});

test("a margin entry refuses what its grammar and its owner cannot state", async () => {
  const { registerContribution } =
    await import("../../browser/runtime/features/contributions.js");
  const { contributionEntry } =
    await import("../../browser/runtime/features/contribution-controls.js");
  const entry = { key: "cancel", icon: "cross", label: "Cancel" };
  // Every axis has a default, so an axis named wrongly, the way a rename of this
  // vocabulary reaches a call site, would otherwise state nothing and say nothing.
  assert.throws(
    () => contributionEntry({ ...entry, role: "escape" }),
    /^TypeError: Unknown contribution entry option: role$/,
  );
  // The rows of the scope an entry names are checked as written, as an element's
  // `lfCommands` are.
  assert.throws(
    () =>
      contributionEntry({
        ...entry,
        scope: { title: "Malformed", rows: [{ id: "Not an id", title: "run" }] },
      }),
    /not a stable command id/,
  );
  const scope = commandScope("Status command", [
    {
      id: "fixture.status",
      keys: ["x"],
      title: "Act from status",
      run: () => {},
    },
  ]);
  assert.throws(
    () =>
      contributionEntry({
        key: "sent",
        icon: "sent",
        label: "Sent",
        behavior: "status",
        scope,
      }),
    /^TypeError: A status contribution entry cannot have a command scope$/,
  );
  // One owner plus one entry key identifies one activation source.
  const target = document.createElement("section");
  document.body.append(target);
  assert.throws(
    () =>
      registerContribution({
        key: "ambiguous",
        target,
        read: () => ({
          entries: ["First", "Second"].map((label) =>
            contributionEntry({ key: "same", icon: "dot", label }),
          ),
        }),
        activate: () => {},
      }),
    /^TypeError: Duplicate contribution entry key "same" in contribution "ambiguous"$/,
  );
  target.remove();
});

test("context aliases project the selected source route's availability", async () => {
  const { commandEntries, commandPresentations, bindings, live } =
    await import("../../browser/runtime/dom/keyboard/bindings.js");
  const { scopesAt } = await import("../../browser/runtime/dom/keyboard/scopes.js");
  const owner = document.createElement("section");
  const one = document.createElement("button");
  const two = document.createElement("button");
  owner.append(one, two);
  document.body.append(owner);
  let first = false;
  keys(owner, "Route aliases", [
    {
      id: "probe.aliases",
      title: "Act",
      keys: ["ArrowLeft", "ArrowRight"],
      routes: [
        {
          id: "probe.alias-one",
          title: "First",
          binding: "ArrowLeft",
          contextKeys: ["1"],
          control: one,
          when: () => first,
        },
        {
          id: "probe.alias-two",
          title: "Second",
          binding: "ArrowRight",
          contextKeys: ["2"],
          control: two,
          when: () => !first,
        },
      ],
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  const contextual = scopesAt(owner).find((scope) => scope.contextual).rows[0];
  assert.deepEqual(bindings(readAtom, contextual), ["1", "2"]);
  assert.equal(live(readAtom, contextual), true);
  assert.deepEqual(
    commandEntries(readAtom, contextual).map(({ id }) => id),
    ["probe.alias-two"],
  );
  assert.deepEqual(commandEntries(readAtom, contextual, ["1"]), []);
  assert.deepEqual(
    commandPresentations(readAtom, contextual, bindings(readAtom, contextual), {
      includeUnavailable: true,
    }).map(({ id }) => id),
    ["probe.alias-one", "probe.alias-two"],
  );
  first = true;
  paintKeys();
  reflectKeys();
  assert.deepEqual(
    commandEntries(readAtom, contextual).map(({ id }) => id),
    ["probe.alias-one"],
  );
  assert.deepEqual(commandEntries(readAtom, contextual, ["2"]), []);
  owner.remove();
});

test("the command reference retains unavailable command identities", async () => {
  const { commandPresentations } =
    await import("../../browser/runtime/dom/keyboard/bindings.js");
  const row = { id: "probe.leave", keys: ["Tab"], when: () => false, run: () => {} };
  assert.deepEqual(commandPresentations(readAtom, row), []);
  assert.deepEqual(
    commandPresentations(readAtom, row, ["Tab"], { includeUnavailable: true }).map(
      ({ id }) => id,
    ),
    ["probe.leave"],
  );
});

test("page command scopes share native activation and hand removed controls back", async () => {
  const { pageScope } = await import("../../browser/runtime/dom/keyboard/register.js");
  const control = document.createElement("button");
  document.body.append(control);
  let available = true;
  let runs = 0;
  const remove = pageScope("thread", {
    rows: [
      {
        id: "probe.page",
        title: "Apply page action",
        keys: ["x"],
        touch: false,
        control,
        when: () => available,
        run: () => runs++,
      },
    ],
  });
  reflectFirstScopes();
  control.click();
  assert.equal(runs, 1);
  available = false;
  paintKeys();
  reflectKeys();
  assert.equal(control.getAttribute("aria-disabled"), "true");
  assert.equal(control.disabled, false);
  remove();
  reflectKeys();
  assert.equal(control.disabled, false);
  control.click();
  assert.equal(runs, 1);
  control.remove();
});

test("a projected scope withdrawal preserves a native control's pending handback", async () => {
  const { projectCommandScope } =
    await import("../../browser/runtime/dom/keyboard/scopes.js");
  const owner = document.createElement("section");
  const control = document.createElement("button");
  owner.append(control);
  document.body.append(owner);
  keys(owner, "Temporary action", [
    {
      id: "probe.temporary",
      title: "Temporary",
      keys: ["x"],
      control,
      when: () => false,
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  assert.equal(control.getAttribute("aria-disabled"), "true");
  assert.equal(control.disabled, false);
  const projection = commandScope("Projected keys", [
    { id: "probe.projected-only", title: "Project", keys: ["y"], run: () => {} },
  ]);
  projectCommandScope(control, "probe", projection);
  keys(owner, "Empty", []);
  projectCommandScope(control, "probe", null);
  reflectKeys();
  assert.equal(control.disabled, false);
  owner.remove();
});

test("a disappearing projected command refuses instead of becoming a generic action", async () => {
  const { registerContribution } =
    await import("../../browser/runtime/features/contributions.js");
  const owner = document.createElement("section");
  document.body.append(owner);
  let routeId = "probe.current";
  let runs = 0;
  const row = {
    id: "probe.changing",
    title: "Changing",
    keys: ["x"],
    routes: () => [{ id: routeId, title: "Current", binding: "x" }],
    run: () => runs++,
  };
  const scope = commandScope("Changing projection", [row]);
  const registration = registerContribution({
    key: "changing-projected-command",
    target: owner,
    read: () => ({
      entries: [
        {
          key: "apply",
          icon: "check",
          label: "Apply",
          scope,
          activation: "probe.current",
        },
      ],
    }),
  });
  assert.equal(registration.activate("apply"), true);
  routeId = "probe.other";
  paintKeys();
  reflectKeys();
  assert.equal(registration.entry("apply").disabled, true);
  assert.equal(registration.activate("apply"), false);
  routeId = "probe.current";
  paintKeys();
  reflectKeys();
  assert.equal(registration.entry("apply").disabled, false);
  assert.equal(registration.activate("apply"), true);
  const run = row.run;
  delete row.run;
  paintKeys();
  reflectKeys();
  assert.equal(registration.entry("apply").disabled, true);
  assert.equal(registration.activate("apply"), false);
  row.run = run;
  paintKeys();
  reflectKeys();
  assert.equal(registration.activate("apply"), true);
  assert.equal(runs, 3);
  registration.unregister();
  owner.remove();
});

// The hints stand in a fixed layer, which a script may place by what another box's
// scroll moved, as the margin's pins follow the page.
test("a scroll's end paints the hints at rest after a paint made while it moved, whatever box it scrolled", async () => {
  const { createCommandHints } =
    await import("../../browser/runtime/readings/key-badges/command-hints.js");
  const layer = document.createElement("div");
  layer.style.position = "fixed";
  const control = document.createElement("button");
  const badge = document.createElement("kbd");
  control.append(badge);
  layer.append(control);
  const box = document.createElement("div");
  document.body.append(layer, box);
  for (const [node, rect] of [
    [control, new DOMRect(0, 0, 40, 20)],
    [badge, new DOMRect(24, 4, 12, 12)],
  ]) {
    node.getBoundingClientRect = () => rect;
    node.getClientRects = () => [rect];
    node.checkVisibility = () => true;
  }
  document.elementFromPoint = () => control;
  keys(layer, "Fixed", [
    {
      id: "probe.fixed-hint",
      title: "Act",
      keys: ["x"],
      control,
      bindingBadge: badge,
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  control.focus();
  const hints = createCommandHints({ presentedControl: (control) => control });
  const frame = () => new Promise((resolve) => nextRender(resolve));
  let paints = 0;
  mountRepaint([
    () => {
      paints += 1;
      hints.paint();
    },
  ]);
  hints.mount();
  try {
    repaint();
    await frame();
    box.dispatchEvent(new window.Event("scroll"));
    await frame();
    const moving = paints;
    while (scrolling()) await frame();
    await frame();
    await frame();
    assert.ok(paints > moving, "the scroll's end painted the hints at rest");
  } finally {
    while (scrolling()) await frame();
    mountRepaint([]);
    hints.destroy();
    delete document.elementFromPoint;
    layer.remove();
    box.remove();
  }
});

// Filling an in-flow face would resize the click target holding it before activation, so
// every lent face, a button's child included, keeps an out-of-flow seat.
test("a lent hint inside a button keeps its out-of-flow seat after withdrawal", async () => {
  const { createCommandHints } =
    await import("../../browser/runtime/readings/key-badges/command-hints.js");
  const owner = document.createElement("section");
  const control = document.createElement("button");
  const badge = document.createElement("kbd");
  control.append(badge);
  owner.append(control);
  document.body.append(owner);
  keys(owner, "Hint ownership", [
    {
      id: "probe.hint-seat",
      title: "Apply",
      keys: ["x"],
      control,
      bindingBadge: badge,
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  control.focus();
  const hints = createCommandHints({
    presentedControl: (control) => control,
  });
  try {
    hints.paint();
    assert.equal(badge.classList.contains("lf-binding-seat"), true);
    assert.equal(badge.classList.contains("lf-key-badge"), true);
    hints.destroy();
    assert.equal(badge.classList.contains("lf-binding-seat"), true);
    assert.equal(badge.classList.contains("lf-key-badge"), true);
    assert.equal(control.contains(badge), true);
  } finally {
    owner.remove();
  }
});

// A face takes no pointer, so the presenter reads what stands at its place. Three faces,
// none over another: one over its own control, which is no box around it, as a card's
// digit stands over its mark; one over the box that holds it, beside its control, as a
// row's digit stands in the row's leading column; and one hung out over another
// widget's box, which may cover it, so it is withheld.
test("a face shows over its control or the box that holds it, and is withheld over anything else", async () => {
  const { createCommandHints } =
    await import("../../browser/runtime/readings/key-badges/command-hints.js");
  const owner = document.createElement("section");
  /** @returns {[Element, Element, Element]} */
  const faced = () => {
    const box = document.createElement("div");
    const control = document.createElement("button");
    const face = document.createElement("kbd");
    box.append(face, control);
    owner.append(box);
    return [box, control, face];
  };
  const [card, mark, cardFace] = faced();
  const [row, rowMark, rowFace] = faced();
  const [stray, strayMark, strayFace] = faced();
  document.body.append(owner);
  const boxes = new Map([
    [card, new DOMRect(0, 0, 100, 20)],
    [mark, new DOMRect(80, 0, 20, 20)],
    [cardFace, new DOMRect(84, 4, 12, 12)],
    [row, new DOMRect(0, 100, 100, 20)],
    [rowMark, new DOMRect(30, 100, 70, 20)],
    [rowFace, new DOMRect(4, 104, 12, 12)],
    [stray, new DOMRect(0, 200, 100, 20)],
    [strayMark, new DOMRect(0, 200, 100, 20)],
    [strayFace, new DOMRect(40, 4, 12, 12)],
  ]);
  for (const [element, box] of boxes) {
    element.getBoundingClientRect = () => box;
    element.getClientRects = () => [box];
    element.checkVisibility = () => true;
  }
  // No chrome stands here to seat the chip a withheld face's route takes instead, so no
  // control takes one.
  for (const control of [mark, rowMark, strayMark])
    control.checkVisibility = () => false;
  // The hit test finds the topmost box that takes the pointer, which no face does.
  const painted = [mark, rowMark, strayMark, card, row, stray];
  document.elementFromPoint = (x, y) =>
    painted.find((element) => {
      const { left, top, right, bottom } = boxes.get(element);
      return x >= left && x <= right && y >= top && y <= bottom;
    }) ?? null;
  keys(
    owner,
    "Faces",
    [
      ["card", mark, cardFace],
      ["row", rowMark, rowFace],
      ["stray", strayMark, strayFace],
    ].map(([name, control, bindingBadge], at) => ({
      id: `probe.${name}-face`,
      title: name,
      keys: [String(at + 1)],
      control,
      bindingBadge,
      run: () => {},
    })),
  );
  reflectFirstScopes();
  mark.focus();
  const hints = createCommandHints({
    presentedControl: (control) => control,
  });
  try {
    hints.paint();
    assert.deepEqual(
      [cardFace, rowFace, strayFace].map((face) =>
        face.hasAttribute("data-lf-binding-badge"),
      ),
      [true, true, false],
    );
    assert.equal(strayFace.style.opacity, "0");
  } finally {
    hints.destroy();
    delete document.elementFromPoint;
    owner.remove();
  }
});

test("a row with target stays live when absent, maps its mounted target, and skips an undefined bindingBadge", async () => {
  const { createCommandHints } =
    await import("../../browser/runtime/readings/key-badges/command-hints.js");
  const { reachingNow: readReaching } =
    await import("../../browser/runtime/dom/keyboard/control-keys.js");
  const owner = document.createElement("section");
  const holder = document.createElement("div");
  const target = document.createElement("textarea");
  const badge = document.createElement("kbd");
  holder.append(target, badge);
  owner.append(holder);
  document.body.append(owner);
  const box = new DOMRect(0, 0, 100, 40);
  const badgeRect = new DOMRect(80, 10, 14, 14);
  for (const [el, rect] of [
    [holder, box],
    [target, box],
    [badge, badgeRect],
  ]) {
    el.getBoundingClientRect = () => rect;
    el.getClientRects = () => [rect];
    el.checkVisibility = () => true;
  }
  document.elementFromPoint = () => target;
  // The target the row names, which its cell reads through `get`.
  const current = createStateAtom(/** @type {Element | null} */ (null));
  let showBadge = false;
  keys(owner, "Target row", [
    {
      id: "probe.target-entry",
      title: "Enter box",
      keys: ["c"],
      target: (get) => get(current.atom),
      bindingBadge: () => (showBadge ? badge : undefined),
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  const hints = createCommandHints({
    presentedControl: (control) => control,
  });
  try {
    // Absent target keeps the command live without mapping a control.
    owner.tabIndex = 0;
    owner.focus();
    const absent = readReaching();
    assert.deepEqual(absent.commands.get("probe.target-entry"), ["c"]);
    assert.equal(absent.controls.has(target), false);

    // Mounted target maps `c` to the target, and undefined bindingBadge paints no face or chip.
    current.set(target);
    const mounted = readReaching();
    assert.deepEqual(mounted.controls.get(target), ["c"]);
    hints.paint();
    assert.equal(badge.hasAttribute("data-lf-binding-badge"), false);

    // Returning the badge element lends it the key.
    showBadge = true;
    hints.paint();
    assert.equal(badge.hasAttribute("data-lf-binding-badge"), true);
    assert.equal(badge.textContent, "c");

    // Switching back to undefined restores the badge.
    showBadge = false;
    hints.paint();
    assert.equal(badge.hasAttribute("data-lf-binding-badge"), false);
  } finally {
    hints.destroy();
    delete document.elementFromPoint;
    owner.remove();
  }
});

test("checked rejects declaring both control and target or target without run", async () => {
  const { checked } = await import("../../browser/runtime/dom/keyboard/bindings.js");
  const button = document.createElement("button");
  assert.throws(
    () =>
      checked(
        [
          {
            id: "probe.both-control-target",
            title: "Both",
            keys: ["x"],
            control: button,
            target: button,
            run: () => {},
          },
        ],
        "both",
      ),
    /cannot declare both control and target/,
  );
  assert.throws(
    () =>
      checked(
        [
          {
            id: "probe.target-no-run",
            title: "No run",
            keys: ["x"],
            target: button,
          },
        ],
        "no run",
      ),
    /names a target without run or runKey/,
  );
  assert.throws(
    () =>
      checked(
        [
          {
            id: "probe.mixed-route",
            title: "Mixed",
            keys: ["x"],
            control: button,
            routes: [
              { id: "probe.mixed-sub", title: "Sub", binding: "x", target: button },
            ],
            run: () => {},
          },
        ],
        "mixed",
      ),
    /cannot declare both control and target/,
  );
});

// Titles describe a declared action, so validating them needs no rendered browser.
test("decision rows and routes reject computed titles with their command identity", () => {
  const source = document.createElement("section");
  const control = document.createElement("button");
  source.append(control);
  for (const row of [
    {
      id: "test.invalid-row-name",
      keys: [],
      control,
      decision: true,
      title: () => true,
    },
    {
      id: "test.route-family",
      keys: ["ArrowLeft"],
      title: "Inspect",
      control,
      routes: [
        {
          id: "test.invalid-route-name",
          binding: "ArrowLeft",
          decision: true,
          title: () => true,
        },
      ],
    },
  ]) {
    const id = row.routes?.[0].id ?? row.id;
    assert.throws(
      () => decisionControls(readAtom, [{ source, row }], "the test obligation"),
      (error) => error.message.includes(id) && error.message.includes("title"),
    );
  }
});

test("command declarations reject malformed identity, labels, and bindings at their owner", () => {
  const control = document.createElement("button");
  document.body.append(control);
  const invalid = [
    [{ keys: ["F5"], title: "Anonymous" }, /not a stable command id/],
    [
      { id: "Sentence shaped identity", keys: ["F5"], title: "Named badly" },
      /not a stable command id/,
    ],
    [
      { id: "test.noncanonical", keys: ["Shift+Mod+x"], title: "Work" },
      /write the canonical Mod\+Shift\+x/,
    ],
    [
      { id: "test.named-space", keys: ["Space"], title: "Work" },
      /write the canonical " "/,
    ],
    [
      { id: "test.bad-context", contextKeys: ["Ctrl+1"], title: "Work" },
      /Ctrl is no modifier/,
    ],
    [
      { id: "test.bad-description", keys: ["F6"], title: "Work", description: true },
      /description/,
    ],
    [
      {
        id: "test.invalid-decision",
        keys: [],
        control,
        decision: "Invalid",
        title: "Work",
      },
      /decision/i,
    ],
    [
      {
        id: "test.invalid-decision-family",
        keys: ["ArrowLeft"],
        control,
        title: "Work",
        routes: [
          {
            id: "test.invalid-decision-route",
            binding: "ArrowLeft",
            decision: "Invalid",
            title: "Work",
          },
        ],
      },
      /decision/i,
    ],
    [
      { id: "test.empty-decision", keys: [], control, decision: true, title: "  " },
      /title/i,
    ],
    [{ id: "test.invisible-command", keys: [] }, /title/i],
    [{ id: "test.empty-label", keys: [], label: "  ", title: "" }, /title/i],
  ];
  try {
    for (const [row, error] of invalid)
      assert.throws(() => keys(control, "Invalid declaration", [row]), error);
    assert.throws(
      () =>
        keys(control, "Duplicate declaration", [
          { id: "test.same", keys: ["F5"], title: "First" },
          { id: "test.same", keys: ["F6"], title: "Second" },
        ]),
      /declares test.same twice/,
    );
  } finally {
    control.remove();
  }
});

test("command aliases conflict by their canonical meaning while shifted Space stays distinct", () => {
  for (const [keys, meaning] of [
    [["Mod+Shift+x", "Shift+Mod+x"], "Shift+Mod+x"],
    [["a", "A"], "A"],
    [["?", "Shift+?"], "Shift+?"],
  ]) {
    assert.throws(
      () =>
        activeRows(
          readAtom,
          keys.map((key, index) => ({
            keys: [key],
            title: `Meaning ${index}`,
          })),
          "Alias meanings",
        ),
      (error) => error.message.includes(`two live meanings for ${meaning}`),
    );
  }
  assert.equal(
    activeRows(readAtom, [
      { keys: [" "], title: "Read down" },
      { keys: ["Shift+ "], title: "Read up" },
    ]).length,
    2,
  );
  assert.deepEqual(
    [canonicalBinding(" "), canonicalBinding("Shift+ ")],
    [" ", "Shift+ "],
  );
  for (const [binding, shiftKey, expected] of [
    [" ", false, true],
    [" ", true, false],
    ["Shift+ ", true, true],
    ["Shift+ ", false, false],
  ])
    assert.equal(
      bindingAnswers(binding, {
        key: " ",
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey,
      }),
      expected,
    );
});

test("a key is named beside a row only while its press would run the row", (t) => {
  const owner = document.createElement("div");
  owner.tabIndex = -1;
  const inner = document.createElement("button");
  owner.append(inner);
  document.body.append(owner);
  t.after(() => owner.remove());
  const run = () => {};
  const rows = [
    { id: "fixture.cancel", keys: ["Escape"], title: "cancel", run },
    { id: "fixture.top", keys: ["g"], title: "top", run },
    { id: "fixture.off", keys: ["x"], title: "unavailable", when: () => false, run },
    // A mode's own key and another way out, under one title.
    { id: "fixture.leave", keys: ["w"], title: "leave", run },
    { id: "fixture.out", keys: ["q"], title: "leave", run },
  ];
  keys(owner, commandScope("Fixture", rows));
  owner.focus();
  assert.equal(saying(rows), "Escape cancel, g top, w or q leave");
  assert.equal(activeCommandBinding(readAtom, ["fixture.top"]), "g");
  // A nearer scope takes `g`, so from inside it the outer row's `g` goes unsaid, in an
  // announcement and beside the command alike.
  keys(
    inner,
    commandScope("Inner", [{ id: "fixture.inner", keys: ["g"], title: "inner", run }]),
  );
  inner.focus();
  assert.equal(saying(rows), "Escape cancel, w or q leave");
  assert.equal(activeCommandBinding(readAtom, ["fixture.top"]), null);
  // A widget's announcement that gives the rows is heard with the same keys after its
  // words, read as the words are said.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  window.dispatchEvent(
    new CustomEvent("lf-announce", { detail: { words: "Card grabbed", rows } }),
  );
  t.mock.timers.runAll();
  assert.equal(liveEl.textContent, "Card grabbed — Escape cancel, w or q leave");
});

test("an announced scope says no key on a touchscreen", (t) => {
  Object.defineProperty(coarsePointer, "matches", {
    configurable: true,
    get: () => true,
  });
  t.after(() => delete coarsePointer.matches);
  assert.equal(saying([{ id: "fixture.top", keys: ["g"], title: "top" }]), "");
});

test("a widget's commands stand from when it says them until it withdraws them", () => {
  const owner = document.createElement("section");
  const inner = owner.attachShadow({ mode: "open" });
  const part = inner.appendChild(document.createElement("div"));
  const declared = (/** @type {Element} */ at) =>
    commandsWithin(readAtom, at).map(({ row }) => row.id);
  const say = (/** @type {Element} */ at) =>
    at.dispatchEvent(new CustomEvent("lf-commands", { bubbles: true, composed: true }));
  const rows = [{ id: "declared.run", title: "run", keys: ["Alt+1"], run: () => {} }];
  // Nothing hears an element out of the page, so its keys are read once it says them
  // from inside it.
  owner.lfCommands = { title: "Declared", rows };
  say(owner);
  document.body.append(owner);
  try {
    assert.deepEqual(declared(owner), []);
    assert.equal(commandsUnread(owner), true);
    say(owner);
    assert.deepEqual(declared(owner), ["declared.run"]);
    assert.equal(commandsUnread(owner), false);
    assert.equal(commandsUnread(part), false);
    owner.lfCommands = null;
    say(owner);
    assert.deepEqual(declared(owner), []);
    // The element read is the one the event began at, inside a shadow root too.
    part.lfCommands = { title: "Declared", rows };
    say(part);
    assert.deepEqual(
      commandsWithin(readAtom, owner).map(({ source }) => source),
      [part],
    );
    part.lfCommands = null;
    say(part);
    assert.deepEqual(declared(owner), []);
    // A malformed declaration is refused, and reported as the element's failure.
    /** @type {unknown[]} */
    const failures = [];
    const hear = (/** @type {ErrorEvent} */ event) => {
      failures.push([event.composedPath()[0], event.error.message]);
      event.stopPropagation();
    };
    owner.addEventListener("error", hear);
    owner.lfCommands = {
      title: "Declared",
      rows: [{ id: "Not an id", title: "run", keys: ["Alt+1"], run: () => {} }],
    };
    say(owner);
    owner.removeEventListener("error", hear);
    assert.equal(failures.length, 1);
    // A declaration Leaf refused is one it read: the failure says what is wrong.
    const fresh = inner.appendChild(document.createElement("div"));
    fresh.lfCommands = owner.lfCommands;
    fresh.addEventListener("error", hear);
    say(fresh);
    assert.equal(failures.length, 2);
    assert.equal(commandsUnread(fresh), false);
    assert.equal(failures[0][0], owner);
    assert.match(failures[0][1], /not a stable command id/);
    assert.deepEqual(declared(owner), []);
  } finally {
    owner.remove();
  }
});

test("a view draws its keys: a row sends its message to the instance that drew them, or presses the control its selector names", async () => {
  const { Html, Schema, UiSchema } = await import("/vendor/effect-ui.js");
  const { Contribute, defineWidget, widgetProps } =
    await import("/runtime/effect-widget.js");
  const Message = UiSchema.TaggedEnum({ Went: { step: Schema.Number } });
  // A child component draws the keys; its parent counts nothing they send.
  const Stepper = Html.component({
    name: "Stepper",
    props: Schema.Struct({}),
    model: Schema.Struct({ step: Schema.Number }),
    message: Message,
  }).make({
    init: () => ({ step: 1 }),
    update: { Went: (_, { step }) => ({ step }) },
    view: (h, /** @type {{step: number}} */ model) =>
      h.div
        .attr("tabindex", "0")
        .onMount(
          Contribute({
            keys: {
              title: "Stepping",
              rows: [
                {
                  id: "step.first",
                  title: "First",
                  keys: ["Home"],
                  when: model.step > 0,
                  message: Message.Went({ step: 0 }),
                },
                {
                  id: "step.next",
                  title: "Next",
                  keys: ["ArrowRight"],
                  control: ".next",
                },
              ],
            },
          }),
        )
        .children(
          h.output.children(String(model.step)),
          h.button
            .class("next")
            .on("click", Message.Went({ step: model.step + 1 }))
            .children("Next"),
        ),
  });
  const Parent = Html.component({
    name: "Parent",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({ went: Schema.Number }),
    message: Message,
  }).make({
    init: () => ({ went: 0 }),
    update: { Went: ($) => ({ went: $.model.went + 1 }) },
    view: (h, /** @type {{went: number}} */ model) =>
      h.section.children(
        h.span.class("went").children(String(model.went)),
        Stepper(h, { key: "stepper", props: {} }),
      ),
  });
  const tag = "lf-view-keys";
  defineWidget(tag, Parent);
  const el = document.createElement(tag);
  document.body.append(el);
  const drawn = () => new Promise((resolve) => setTimeout(resolve));
  const press = (/** @type {string} */ key) =>
    new window.KeyboardEvent("keydown", { key, cancelable: true });
  const step = () => el.querySelector("output")?.textContent;
  const live = () => commandsWithin(readAtom, el).map(({ row }) => row.id);
  try {
    await drawn();
    assert.deepEqual(live(), ["step.first", "step.next"]);
    /** @type {HTMLElement} */ (el.querySelector("[tabindex]")).focus();
    dispatchKey(press("ArrowRight"));
    await drawn();
    assert.equal(step(), "2");
    dispatchKey(press("Home"));
    await drawn();
    assert.equal(step(), "0");
    assert.equal(el.querySelector(".went")?.textContent, "0");
    // The draw stated First's availability again, as the step it drew.
    assert.deepEqual(live(), ["step.next"]);
  } finally {
    el.remove();
  }
});

// A widget drawing `view(h, model, props)` as its root, with `Contribute` where the view
// puts them, each test's own tag, mounted on the page.
let keyed = 0;
/** @param {(h: any, model: any, props: any) => any} view @param {object} [more] */
const keysWidget = async (view, more = {}) => {
  const { Html, Schema, UiSchema } = await import("/vendor/effect-ui.js");
  const { defineWidget, widgetProps } = await import("/runtime/effect-widget.js");
  const Message = UiSchema.TaggedEnum({ Went: { step: Schema.Number } });
  const Widget = Html.component({
    name: "KeysWidget",
    props: Schema.Struct({ ...widgetProps, target: Schema.optional(Schema.Unknown) }),
    model: Schema.Struct({ step: Schema.Number }),
    message: Message,
  }).make({
    init: () => ({ step: 0 }),
    update: { Went: (_, { step }) => ({ step }) },
    view: (h, model) => view(h, model, h.props),
  });
  const tag = `lf-keys-${++keyed}`;
  defineWidget(tag, Widget, { properties: ["target"], ...more });
  const el = /** @type {HTMLElement & {target?: unknown}} */ (
    document.createElement(tag)
  );
  document.body.append(el);
  await new Promise((resolve) => setTimeout(resolve));
  return { el, Message };
};
const settle = () => new Promise((resolve) => setTimeout(resolve));
const keydown = (/** @type {string} */ key) =>
  new window.KeyboardEvent("keydown", { key, cancelable: true });

test("a widget's first keys stand as it connects, before anything else runs", async () => {
  const { Html, Schema } = await import("/vendor/effect-ui.js");
  const { Contribute, defineWidget, widgetProps } =
    await import("/runtime/effect-widget.js");
  const Plain = Html.component({
    name: "Plain",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      h.div.onMount(
        Contribute({
          keys: {
            title: "Now",
            rows: [{ id: "keys.now", title: "Now", keys: ["Alt+n"] }],
          },
        }),
      ),
  });
  defineWidget("lf-keys-now", Plain);
  const el = document.createElement("lf-keys-now");
  document.body.append(el);
  try {
    assert.equal(el.lfCommands?.title, "Now");
  } finally {
    el.remove();
  }
});

test("keys a view draws on its own node answer on the widget's element too", async () => {
  const { Contribute } = await import("/runtime/effect-widget.js");
  const { el } = await keysWidget((h, model) =>
    h.div
      .onMount(
        Contribute({
          keys: {
            title: "Stepping",
            rows: [
              {
                id: "keys.home",
                title: "First",
                keys: ["Home"],
                message: { _tag: "Went", step: 9 },
              },
            ],
          },
        }),
      )
      .children(h.output.children(String(model.step))),
  );
  el.tabIndex = 0;
  try {
    el.focus();
    dispatchKey(keydown("Home"));
    await settle();
    assert.equal(el.querySelector("output")?.textContent, "9");
  } finally {
    el.remove();
  }
});

test("a row's control and badge selectors name the nodes that stand now, after a draw replaces them under the same keys", async () => {
  const { Contribute } = await import("/runtime/effect-widget.js");
  const { el } = await keysWidget((h, model) =>
    h.div
      .onMount(
        Contribute({
          keys: {
            title: "Going",
            rows: [
              { id: "keys.go", title: "Go", control: ".go", bindingBadge: ".go-key" },
            ],
          },
        }),
      )
      .children(
        h.button
          .key(`go-${model.step}`)
          .class("go")
          .children("Go", h.span.class("go-key")),
        h.button
          .class("bump")
          .on("click", { _tag: "Went", step: model.step + 1 })
          .children("Bump"),
      ),
  );
  const row = () => el.lfCommands?.rows[0];
  try {
    const first = el.querySelector(".go");
    assert.equal(row()?.control?.(readAtom), first);
    assert.equal(row()?.bindingBadge?.(readAtom), first?.querySelector(".go-key"));
    /** @type {HTMLElement} */ (el.querySelector(".bump")).click();
    await settle();
    const second = el.querySelector(".go");
    assert.notEqual(second, first);
    assert.equal(row()?.control?.(readAtom), second);
    assert.equal(row()?.bindingBadge?.(readAtom), second?.querySelector(".go-key"));
  } finally {
    el.remove();
  }
});

test("a row's control selector names for its availability the control each draw leaves, whatever starts the draw", async () => {
  const { Contribute } = await import("/runtime/effect-widget.js");
  const { el } = await keysWidget((h, model, props) =>
    h.div
      .onMount(
        Contribute({
          keys: {
            title: "Holding",
            rows: [
              {
                id: "keys.held",
                title: "Held",
                keys: ["Alt+h"],
                control: ".held",
                when: false,
                message: { _tag: "Went", step: 0 },
              },
            ],
          },
        }),
      )
      .children(
        h.button
          .key(`held-${String(props.target)}-${model.step}`)
          .class("held")
          .children("Held"),
        h.button
          .class("bump")
          .on("click", { _tag: "Went", step: model.step + 1 })
          .children("Bump"),
      ),
  );
  const held = () => /** @type {HTMLElement} */ (el.querySelector(".held"));
  try {
    reflectKeys();
    assert.equal(held().getAttribute("aria-disabled"), "true");
    // A set's draw replaces the control.
    let before = held();
    el.target = "set";
    await settle();
    reflectKeys();
    assert.notEqual(held(), before);
    assert.equal(held().getAttribute("aria-disabled"), "true");
    // So does a draw the component's own message starts.
    before = held();
    /** @type {HTMLElement} */ (el.querySelector(".bump")).click();
    await settle();
    reflectKeys();
    assert.notEqual(held(), before);
    assert.equal(held().getAttribute("aria-disabled"), "true");
  } finally {
    el.remove();
  }
});

test("Contribute states each draw's keys once it commits, reports a refused one and reads the next", async () => {
  const { Contribute } = await import("/runtime/effect-widget.js");
  /** @type {unknown[]} */
  const failures = [];
  const { el, Message } = await keysWidget((h, model) =>
    h.div
      .onMount(
        Contribute({
          keys: {
            title: "Stepping",
            rows: [
              {
                id: "keys.later",
                title: "Later",
                // Read as the scope is stated: the node drawn after this one stands.
                keys: () => (document.querySelector(".later") ? ["Alt+l"] : []),
                ...(model.step === 1 && { run: () => {} }),
                message: { _tag: "Went", step: model.step + 1 },
              },
            ],
          },
        }),
      )
      .children(
        h.button
          .class("act")
          .on("click", { _tag: "Went", step: model.step + 1 })
          .children("Go"),
        model.step > 0 ? h.span.class("later").children("later") : null,
      ),
  );
  el.addEventListener("error", (event) => {
    failures.push(/** @type {ErrorEvent} */ (event).error.message);
    event.stopPropagation();
  });
  const live = () =>
    commandsWithin(readAtom, el).map(({ row }) => [
      row.id,
      ...(typeof row.keys === "function" ? row.keys() : (row.keys ?? [])),
    ]);
  try {
    assert.deepEqual(live(), [["keys.later"]]);
    /** @type {HTMLElement} */ (el.querySelector(".act")).click();
    await settle();
    // A row that both runs and sends a message is refused, and the scope standing stays.
    assert.equal(failures.length, 1);
    assert.match(String(failures[0]), /names more than one of message, run and runKey/);
    /** @type {HTMLElement} */ (el.querySelector(".act")).click();
    await settle();
    // The next draw is read: its key reads the node drawn after the Contribute node.
    assert.deepEqual(live(), [["keys.later", "Alt+l"]]);
    void Message;
  } finally {
    el.remove();
  }
});

test("Contribute compares a node by itself and withdraws only the scope it stated", async () => {
  const { Contribute } = await import("/runtime/effect-widget.js");
  // Two detached drawings, alike in every property: each is its own target.
  const svg = "http://www.w3.org/2000/svg";
  const targets = [
    document.createElementNS(svg, "svg"),
    document.createElementNS(svg, "svg"),
  ];
  const { el } = await keysWidget((h, _model, props) =>
    props.target === undefined
      ? h.div
      : h.div.onMount(
          Contribute({
            keys: {
              title: "Targets",
              rows: [
                {
                  id: "keys.target",
                  title: "Target",
                  keys: ["Alt+t"],
                  control: targets[props.target],
                  run: () => {},
                },
              ],
            },
          }),
        ),
  );
  const said = () => el.lfCommands?.rows[0]?.control;
  try {
    el.target = 0;
    await settle();
    assert.equal(said(), targets[0]);
    el.target = 1;
    await settle();
    assert.equal(said(), targets[1]);
    // A scope another writer stated since stays when the Mount leaves.
    const other = { title: "Other", rows: [] };
    el.lfCommands = other;
    el.target = undefined;
    await settle();
    assert.equal(el.lfCommands, other);
  } finally {
    el.remove();
  }
});

test("a button a row names by selector answers its first click, before any frame", async () => {
  const { Contribute } = await import("/runtime/effect-widget.js");
  const { el } = await keysWidget((h, model) =>
    h.div
      .onMount(
        Contribute({
          keys: {
            title: "Pressing",
            rows: [
              {
                id: "keys.press",
                title: "Press",
                keys: ["Alt+p"],
                control: ".press",
                message: { _tag: "Went", step: model.step + 1 },
              },
            ],
          },
        }),
      )
      .children(
        h.button.class("press").children("Press"),
        h.output.children(String(model.step)),
      ),
  );
  try {
    /** @type {HTMLElement} */ (el.querySelector(".press")).click();
    await settle();
    assert.equal(el.querySelector("output")?.textContent, "1");
  } finally {
    el.remove();
  }
});

test("a declaration whose control can't be read is refused before it touches a button", () => {
  const owner = document.createElement("section");
  const button = owner.appendChild(document.createElement("button"));
  button.disabled = true;
  document.body.append(owner);
  const say = () =>
    owner.dispatchEvent(
      new CustomEvent("lf-commands", { bubbles: true, composed: true }),
    );
  /** @type {unknown[]} */
  const failures = [];
  owner.addEventListener("error", (event) => {
    failures.push(event);
    event.stopPropagation();
  });
  try {
    owner.lfCommands = {
      title: "Standing",
      rows: [{ id: "refuse.standing", title: "Stand", keys: ["Alt+8"], run: () => {} }],
    };
    say();
    owner.lfCommands = {
      title: "Refused",
      rows: [
        {
          id: "refuse.button",
          title: "Button",
          keys: ["Alt+7"],
          control: () => button,
          run: () => {},
        },
        {
          id: "refuse.broken",
          title: "Broken",
          keys: ["Alt+6"],
          control: () => {
            throw new Error("no control");
          },
          run: () => {},
        },
      ],
    };
    say();
    assert.equal(failures.length, 1);
    assert.deepEqual(
      commandsWithin(readAtom, owner).map(({ row }) => row.id),
      ["refuse.standing"],
    );
    assert.equal(button.disabled, true);
  } finally {
    owner.remove();
  }
});

test("a declaration said while another is being stood up leaves the one said last", () => {
  const owner = document.createElement("section");
  const rows = (/** @type {string} */ id) => [
    { id, title: id, keys: ["Alt+9"], run: () => {} },
  ];
  const say = () =>
    owner.dispatchEvent(
      new CustomEvent("lf-commands", { bubbles: true, composed: true }),
    );
  const later = { title: "Later", rows: rows("race.later") };
  // A watch on the element whose arrival is still to be heard says another declaration.
  watchOwner(owner, {
    connect() {
      owner.lfCommands = later;
      say();
    },
  });
  document.body.append(owner);
  try {
    owner.lfCommands = { title: "First", rows: rows("race.first") };
    say();
    assert.deepEqual(
      commandsWithin(readAtom, owner).map(({ row }) => row.id),
      ["race.later"],
    );
    owner.lfCommands = null;
    say();
    assert.deepEqual(commandsWithin(readAtom, owner), []);
  } finally {
    owner.remove();
  }
});

test("one stated object is one scope on each element and margin entry that holds it", async () => {
  const { registerContribution } = await import("/runtime/features/contributions.js");
  const { presentContributionEntry } =
    await import("/runtime/features/contribution-controls.js");
  const owner = document.createElement("section");
  const editor = owner.appendChild(document.createElement("div"));
  const control = owner.appendChild(document.createElement("button"));
  document.body.append(owner);
  let runs = 0;
  const stated = {
    title: "Stated",
    rows: [{ id: "stated.run", title: "Run", keys: ["Alt+2"], run: () => runs++ }],
  };
  for (const at of [owner, editor]) {
    at.lfCommands = stated;
    at.dispatchEvent(new CustomEvent("lf-commands", { bubbles: true, composed: true }));
  }
  const entry = {
    key: "run",
    icon: "check",
    label: "Run",
    activation: "stated.run",
    scope: stated,
  };
  // An entry's control in the widget, as a seated margin entry's is.
  presentContributionEntry(control, entry);
  const registration = registerContribution({
    key: "stated-probe",
    target: owner,
    read: () => ({ entries: [entry] }),
  });
  try {
    reflectFirstScopes();
    reflectKeys();
    // Two elements hold the scope and an entry's control projects it, and the widget's
    // commands count it once: an entry naming another object would add a second.
    assert.deepEqual(
      commandsWithin(readAtom, owner).map(({ row }) => row.id),
      ["stated.run"],
    );
    // The entry is the command the elements declared: its availability and its run.
    assert.equal(registration.entry("run").disabled, false);
    assert.equal(registration.activate("run"), true);
    assert.equal(runs, 1);
  } finally {
    registration.unregister();
    owner.remove();
  }
});

test("a chosen contribution offer retains its exact reading across a later update", async () => {
  const { registerContribution, contributionEntries } =
    await import("/runtime/features/contributions.js");
  const { materializeContributionControls, activateContributionControl } =
    await import("/runtime/features/contribution-controls.js");
  const owner = document.createElement("section");
  document.body.append(owner);
  let label = "Before the update";
  const registration = registerContribution({
    key: "snapshot-control",
    target: owner,
    read: () => ({ entries: [{ key: "choose", glyph: "✓", label }] }),
    activate() {},
  });
  try {
    const source = [...contributionEntries()].find(
      (source) => source.target() === owner,
    );
    const chosen = source.model;
    label = "After the update";
    registration.update();
    assert.equal(chosen.source(), source);
    assert.equal(chosen.source, source.model.source);
    const before = materializeContributionControls(
      chosen,
      "margin",
      activateContributionControl,
    )(chosen.reading.entries[0]);
    // What an entry says is its preview (annotations/preview.js).
    const { wordsText } = await import("/runtime/base/voice.js");
    const said = (control) => wordsText(control.lfPreview().name);
    assert.match(said(before), /Before the update/);
    const after = materializeContributionControls(
      source.model,
      "margin",
      activateContributionControl,
    )(source.model.reading.entries[0]);
    assert.equal(after, before);
    assert.match(said(after), /After the update/);
  } finally {
    registration.unregister();
    owner.remove();
  }
});

// A focus move reads again the keys whose rows ask where the user is, and only those,
// not every widget's keys and every command button.
test("a focus move reads again only the keys and buttons that ask where the user is", () => {
  const asking = document.createElement("section");
  const still = document.createElement("section");
  const button = document.createElement("button");
  asking.tabIndex = 0;
  still.tabIndex = 0;
  still.append(button);
  document.body.append(asking, still);
  let reads = 0;
  const read = () => {
    reads++;
    return true;
  };
  keys(asking, "Asking", [
    {
      id: "probe.asking",
      title: "Act",
      keys: ["Alt+6"],
      when: (get) => focused(get) === asking,
      run: () => {},
    },
  ]);
  keys(still, "Still", [
    { id: "probe.still", title: "Act", keys: ["Alt+7"], when: read, run: () => {} },
    {
      id: "probe.still-button",
      title: "Press",
      keys: ["Alt+8"],
      control: button,
      when: read,
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  reflectKeys();
  try {
    assert.equal(asking.getAttribute("aria-keyshortcuts"), null);
    reads = 0;
    asking.focus();
    reflectFirstScopes();
    reflectKeys();
    assert.equal(asking.getAttribute("aria-keyshortcuts"), "Alt+6");
    assert.equal(reads, 0);
  } finally {
    asking.remove();
    still.remove();
  }
});

// A package's row asks the browser where focus is, which no signal tracks, so a move
// reads again the scopes around the node the user left and the one they reached, and
// still no other.
test("a focus move reads again the scopes it leaves and enters, whatever their rows ask", () => {
  const scope = document.createElement("section");
  const inside = document.createElement("button");
  const outside = document.createElement("button");
  const still = document.createElement("section");
  scope.append(inside);
  document.body.append(scope, outside, still);
  let reads = 0;
  keys(scope, "Native", [
    {
      id: "probe.native",
      title: "Act",
      keys: ["Alt+5"],
      when: () => scope.contains(document.activeElement),
      run: () => {},
    },
  ]);
  keys(still, "Still", [
    {
      id: "probe.still-native",
      title: "Act",
      keys: ["Alt+4"],
      when: () => {
        reads++;
        return true;
      },
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  reflectKeys();
  try {
    assert.equal(scope.getAttribute("aria-keyshortcuts"), null);
    reads = 0;
    inside.focus();
    reflectFirstScopes();
    reflectKeys();
    assert.equal(scope.getAttribute("aria-keyshortcuts"), "Alt+5");
    outside.focus();
    reflectFirstScopes();
    reflectKeys();
    assert.equal(scope.getAttribute("aria-keyshortcuts"), null);
    assert.equal(reads, 0);
    // The node the user left can be gone by then, and with it the climb to its scope.
    const again = document.createElement("button");
    scope.append(again);
    again.focus();
    reflectFirstScopes();
    reflectKeys();
    assert.equal(scope.getAttribute("aria-keyshortcuts"), "Alt+5");
    again.remove();
    outside.focus();
    reflectFirstScopes();
    reflectKeys();
    assert.equal(scope.getAttribute("aria-keyshortcuts"), null);
  } finally {
    scope.remove();
    outside.remove();
    still.remove();
  }
});

// Physical Escape runs only the winning invocation in escape order, so control chips and
// aria-keyshortcuts advertise Escape only on the winning button while command-reference
// enumeration (`commands: true`) still exposes every live Escape command by id.
test("nested Escape scopes advertise Escape only on the winning button", () => {
  const outer = document.createElement("section");
  const outerBtn = document.createElement("button");
  const inner = document.createElement("div");
  const innerBtn = document.createElement("button");
  inner.append(innerBtn);
  outer.append(outerBtn, inner);
  document.body.append(outer);
  let innerLive = true;
  keys(outer, "Outer", [
    {
      id: "probe.outer-esc",
      title: "Close outer",
      keys: ["Escape"],
      control: outerBtn,
      run: () => {},
    },
  ]);
  keys(inner, "Inner", [
    {
      id: "probe.inner-esc",
      title: "Close inner",
      keys: ["Escape"],
      control: innerBtn,
      when: () => innerLive,
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  reflectKeys();
  try {
    innerBtn.focus();
    paintCoreControls();
    assert.deepEqual(controlKeys(innerBtn), [["esc"]]);
    assert.deepEqual(controlKeys(outerBtn), []);
    assert.equal(innerBtn.getAttribute("aria-keyshortcuts"), "Escape");
    assert.equal(outerBtn.getAttribute("aria-keyshortcuts"), null);
    const refIds = [...availableCommandRoutes(readAtom, { commands: true }).keys()].map(
      (row) => row.id,
    );
    assert.equal(refIds.includes("probe.inner-esc"), true);
    assert.equal(refIds.includes("probe.outer-esc"), true);
    // Once the inner Escape is unavailable, the outer button wins Escape.
    innerLive = false;
    paintKeys();
    paintCoreControls();
    assert.deepEqual(controlKeys(innerBtn), []);
    assert.deepEqual(controlKeys(outerBtn), [["esc"]]);
    assert.equal(innerBtn.getAttribute("aria-keyshortcuts"), null);
    assert.equal(outerBtn.getAttribute("aria-keyshortcuts"), "Escape");
  } finally {
    outer.remove();
  }
});
