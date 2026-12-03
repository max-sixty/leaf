/* What the register's readings hold and let go of as declarations, buttons and the
   preference they read move: a button Leaf runs follows its command across leaving and
   returning, and is handed back once nothing runs its press; a scope refused on its
   first reading leaves no reading behind, and one that replaces another the same
   moment stands validated; a projection outside a frame asks for the frame that paints
   it, and a key pass asks for no frame of its own; a reading that moves and moves back
   within a task writes nothing; the keys a control and a command say
   follow the preference and a control's `disabled`, as a view reading them through
   `get` does; asking for keys keeps nothing; and a press and a frame ask a scope's
   predicates as they stand, whatever they read, with no mark. */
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
  commandKeysNowWith,
  controlKeys,
  paintCoreControls,
  reachingNow,
} from "/runtime/dom/keyboard/control-keys.js";
import { setQuickShortcuts } from "/runtime/dom/keyboard/bindings.js";
import { dispatchKey } from "/runtime/dom/keyboard/dispatch.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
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
const offered = (button) => ({
  disabled: button.disabled,
  ariaDisabled: button.getAttribute("aria-disabled"),
});
// A section holding a button, in the page.
function placed() {
  const owner = document.createElement("section");
  const button = document.createElement("button");
  owner.append(button);
  document.body.append(owner);
  return { owner, button };
}

test("a button Leaf runs follows its command after it leaves the page and returns", async () => {
  const flag = createStateAtom(true);
  const { owner, button } = placed();
  keys(owner, "Returning", [
    {
      id: "probe.returning",
      title: "Act",
      keys: ["F2"],
      control: button,
      when: (get) => get(flag.atom),
      run: () => {},
    },
  ]);
  try {
    reflectFirstScopes();
    reflectKeys();
    assert.equal(button.getAttribute("aria-disabled"), null);
    button.remove();
    await settled();
    owner.append(button);
    await settled();
    reflectKeys();
    flag.set(false);
    reflectKeys();
    assert.equal(button.getAttribute("aria-disabled"), "true");
  } finally {
    owner.remove();
    flag.dispose();
  }
});

test("a button whose row comes to name no key it runs gets its own attributes back", () => {
  const hasKey = createStateAtom(true);
  const { owner, button } = placed();
  button.disabled = true;
  keys(owner, "Keyed", [
    {
      id: "probe.keyed",
      title: "Act",
      keys: (get) => (get(hasKey.atom) ? ["k"] : []),
      control: button,
      when: () => false,
      runKey: () => {},
    },
  ]);
  try {
    reflectFirstScopes();
    reflectKeys();
    assert.deepEqual(offered(button), { disabled: false, ariaDisabled: "true" });
    hasKey.set(false);
    reflectKeys();
    assert.deepEqual(offered(button), { disabled: true, ariaDisabled: null });
  } finally {
    owner.remove();
    hasKey.dispose();
  }
});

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

test("a projection that hands a disabled button to Leaf asks for the frame that paints it", async (t) => {
  mountRepaint([reflectFirstScopes, reflectKeys]);
  t.after(() => mountRepaint([]));
  const { owner, button } = placed();
  button.disabled = true;
  const projector = Symbol("probe");
  try {
    await frame();
    projectCommandScope(
      owner,
      projector,
      commandScope("Projected", [
        {
          id: "probe.projected",
          title: "Act",
          keys: ["F6"],
          control: button,
          when: () => false,
          run: () => {},
        },
      ]),
    );
    await frame();
    await frame();
    assert.deepEqual(offered(button), { disabled: false, ariaDisabled: "true" });
  } finally {
    projectCommandScope(owner, projector, null);
    owner.remove();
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
  mountRepaint([reflectFirstScopes, () => frames++, paintCoreControls, reflectKeys]);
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
      run: () => {},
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
  mountRepaint([reflectFirstScopes, paintCoreControls, reflectKeys]);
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
      run: () => {},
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
  const view = Atom.make((get) => commandKeysNowWith(get, "probe.quick"));
  const stop = registry.mount(view);
  try {
    reflectFirstScopes();
    reflectKeys();
    button.focus();
    paintCoreControls();
    assert.deepEqual(
      [controlKeys(button), commandKeysNow("probe.quick"), registry.get(view)],
      [[["q"]], ["q"], ["q"]],
    );
    setQuickShortcuts(false);
    assert.deepEqual(
      [controlKeys(button), commandKeysNow("probe.quick"), registry.get(view)],
      [[], [], []],
    );
    setQuickShortcuts(true);
    button.disabled = true;
    paintKeys();
    reflectKeys();
    assert.deepEqual([controlKeys(button), commandKeysNow("probe.quick")], [[], []]);
    // A view hears what the frame finds in the document once a frame paints it.
    paintCoreControls();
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
        run: () => {},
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

test("projecting a scope onto an enabled button outside a frame paints its availability", async (t) => {
  mountRepaint([reflectFirstScopes, reflectKeys]);
  t.after(() => mountRepaint([]));
  const { owner, button } = placed();
  const projector = Symbol("probe");
  try {
    await frame();
    projectCommandScope(
      owner,
      projector,
      commandScope("Projected", [
        {
          id: "probe.off",
          title: "Act",
          keys: ["F5"],
          control: button,
          when: () => false,
          run: () => {},
        },
      ]),
    );
    for (let turn = 0; turn < 3; turn++) await frame();
    assert.equal(button.getAttribute("aria-disabled"), "true");
    projectCommandScope(owner, projector, null);
    for (let turn = 0; turn < 3; turn++) await frame();
    assert.equal(button.getAttribute("aria-disabled"), null);
  } finally {
    owner.remove();
  }
});

test("a button whose availability flips in a key pass costs one frame", async (t) => {
  let available = true;
  let frames = 0;
  mountRepaint([() => frames++, reflectFirstScopes, reflectKeys]);
  t.after(() => mountRepaint([]));
  const { owner, button } = placed();
  keys(owner, "Flipping", [
    {
      id: "probe.flip",
      title: "Act",
      keys: ["F4"],
      control: button,
      when: () => available,
      run: () => {},
    },
  ]);
  try {
    for (let turn = 0; turn < 3; turn++) await frame();
    frames = 0;
    available = false;
    paintKeys();
    for (let turn = 0; turn < 4; turn++) await frame();
    assert.equal(button.getAttribute("aria-disabled"), "true");
    assert.equal(frames, 1);
  } finally {
    owner.remove();
  }
});

test("the painters of one pass share one reading of the keys", async (t) => {
  const seen = [];
  mountRepaint([
    reflectFirstScopes,
    () => seen.push(reachingNow()),
    () => seen.push(reachingNow()),
  ]);
  t.after(() => mountRepaint([]));
  await frame();
  assert.equal(seen.length, 2);
  assert.equal(seen[0], seen[1]);
  assert.notEqual(reachingNow(), seen[0]);
});

test("asking for a command's keys keeps nothing", async () => {
  commandKeysNow("probe.none");
  reflectKeys();
  for (let turn = 0; turn < 3; turn++) await settled();
  const before = readings();
  for (let index = 0; index < 20; index++) commandKeysNow(`probe.none-${index}`);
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
  const view = Atom.make((get) => commandKeysNowWith(get, "probe.placed"));
  const stop = registry.mount(view);
  try {
    reflectFirstScopes();
    reflectKeys();
    press();
    assert.equal(reached(), true);
    open = false;
    press();
    assert.equal(reached(), false);
    paintCoreControls();
    assert.deepEqual(registry.get(view), []);
    open = true;
    press();
    assert.equal(ran, 2);
  } finally {
    stop();
    remove();
  }
});
