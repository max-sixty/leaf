/* A key's availability follows what its command's `when` reads through `get`: its
   button's `aria-disabled` and the key in its scope's `aria-keyshortcuts` move when the
   obligations or the user's place it read move, and are not read again when anything
   else does. Each element's and button's reading is let go of once it leaves; a
   predicate's answer is kept for a while after its last read (bindings.js, `holds`),
   which Effect lets go of on its own, so the nodes counted here are the readings. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  commandDeclarationsWithin,
  keys,
  projectCommandScope,
  reflectFirstScopes,
  reflectKeys,
  standKeys,
} from "/runtime/dom/keyboard/scopes.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { focused } from "/runtime/dom/focus.js";
import { readObligations } from "/runtime/widget-api.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
// The registry's nodes less the answers kept a while after their last read.
const readings = () =>
  [...documentRuntime.registry.getNodes().keys()].filter(
    (atom) => typeof atom === "string" || atom.idleTTL === undefined,
  ).length;

// The page's answer, with `view` on its first view's record.
const answer = (changes = {}, view = {}) => {
  const state = servedState(changes);
  Object.assign(state.browser.views[1], view);
  return state;
};
const obligation = {
  id: "todo:t1",
  source: { kind: "todo", id: "t1", subject: { kind: "page" } },
  thread: null,
  message: null,
  prompt: { text: "Check the page", target: null },
  answer: null,
  end: null,
  next_actor: "agent",
  state: "waiting",
  reason: null,
  outcome: null,
  answered: false,
};

// A scope on its own section whose one key presses a button, live while `when` says,
// and how many times `when` has been read.
function scoped(when) {
  const owner = document.createElement("section");
  const button = document.createElement("button");
  owner.append(button);
  document.body.append(owner);
  const counts = { reads: 0 };
  keys(owner, "Probe", [
    {
      id: "probe.press",
      title: "Press",
      keys: ["p"],
      control: button,
      when: (get) => {
        counts.reads++;
        return when(get);
      },
      run: () => {},
    },
  ]);
  reflectFirstScopes();
  reflectKeys();
  const offered = () => ({
    disabled: button.getAttribute("aria-disabled"),
    key: owner.getAttribute("aria-keyshortcuts"),
  });
  return { owner, button, counts, offered };
}

test("a key follows the obligations its when reads, and is read again for nothing else", () => {
  applicationState.identify(1);
  applicationState.adopt(answer());
  const { owner, counts, offered } = scoped(
    (get) => readObligations(get).all.length > 0,
  );
  try {
    assert.deepEqual(offered(), { disabled: "true", key: null });
    const reads = counts.reads;
    // An answer that moves only the agent's name, which the key doesn't read.
    applicationState.adopt(answer({ agent: "Another agent" }));
    reflectKeys();
    assert.equal(counts.reads, reads, "a fact it doesn't read moved");
    applicationState.adopt(answer({}, { obligations: [obligation] }));
    reflectKeys();
    assert.deepEqual(offered(), { disabled: null, key: "p" });
  } finally {
    owner.remove();
    applicationState.adopt(servedState());
  }
});

test("a key follows the user's place its when reads, away from its own scope", () => {
  const target = document.createElement("input");
  const elsewhere = document.createElement("input");
  document.body.append(target, elsewhere);
  const { owner, counts, offered } = scoped((get) => focused(get) === target);
  try {
    assert.deepEqual(offered(), { disabled: "true", key: null });
    target.focus();
    reflectKeys();
    assert.deepEqual(offered(), { disabled: null, key: "p" });
    elsewhere.focus();
    reflectKeys();
    assert.deepEqual(offered(), { disabled: "true", key: null });
    const reads = counts.reads;
    applicationState.adopt(answer({ agent: "Another agent" }));
    reflectKeys();
    assert.equal(counts.reads, reads, "a fact it doesn't read moved");
  } finally {
    owner.remove();
    target.remove();
    elsewhere.remove();
    applicationState.adopt(servedState());
  }
});

test("a scope and a button that leave the page let go of their readings", async () => {
  // Settle the nodes the first reflection makes for the page as a whole.
  const warm = scoped(() => true);
  warm.owner.remove();
  await settled();
  reflectKeys();
  await settled();
  const baseline = readings();
  const { owner } = scoped(() => true);
  assert.ok(readings() > baseline, "a standing scope is read");
  owner.remove();
  await settled();
  reflectKeys();
  await settled();
  await settled();
  assert.equal(readings(), baseline);
});

test("a predicate's atom moving reads each reading of it once, as its first reading did", () => {
  const flag = createStateAtom(false);
  const { owner, counts, offered } = scoped((get) => get(flag.atom));
  try {
    const first = counts.reads;
    flag.set(true);
    reflectKeys();
    assert.deepEqual(offered(), { disabled: null, key: "p" });
    counts.reads = 0;
    flag.set(false);
    reflectKeys();
    assert.deepEqual(offered(), { disabled: "true", key: null });
    assert.equal(counts.reads, first);
  } finally {
    owner.remove();
    flag.dispose();
  }
});

test("a scope whose first reading gives one key two meanings is reported and withdrawn", (t) => {
  const reported = [];
  const report = globalThis.reportError;
  globalThis.reportError = (error) => reported.push(error.message);
  t.after(() => (globalThis.reportError = report));
  const owner = document.createElement("section");
  document.body.append(owner);
  try {
    keys(owner, "Ambiguous", [
      { id: "probe.first", title: "First", keys: ["F2"], run: () => {} },
      { id: "probe.second", title: "Second", keys: ["F2"], run: () => {} },
    ]);
    reflectFirstScopes();
    assert.equal(reported.length, 1);
    assert.match(reported[0], /two live meanings for F2/);
    assert.equal(owner.getAttribute("aria-keyshortcuts"), null);
    assert.deepEqual(commandDeclarationsWithin(owner), []);
  } finally {
    owner.remove();
  }
});

test("a withdrawn scope, an emptied projection and a button that leaves its scope let go", async () => {
  const warm = scoped(() => true);
  warm.owner.remove();
  await settled();
  reflectKeys();
  await settled();
  const baseline = readings();
  // What leaves the page is heard a task later, and read at the next pass.
  const settle = async () => {
    await settled();
    reflectKeys();
    await settled();
    await settled();
  };
  // A scope withdrawn from an element that stays.
  const kept = document.createElement("section");
  document.body.append(kept);
  const withdraw = standKeys(
    kept,
    () => ({
      at: kept,
      title: "Withdrawn",
      rows: [{ id: "probe.withdrawn", title: "Go", keys: ["w"], run: () => {} }],
    }),
    () => {},
  );
  reflectFirstScopes();
  withdraw();
  await settle();
  assert.equal(readings(), baseline, "a withdrawn scope");
  // Controls that no projector ever gave a scope, as unscoped margin entries are.
  const controls = Array.from({ length: 3 }, () => document.createElement("button"));
  for (const control of controls) {
    document.body.append(control);
    projectCommandScope(control, Symbol("unscoped"), null);
  }
  await settle();
  assert.equal(readings(), baseline, "an empty projection");
  // A button removed while the scope that names it stays.
  const { owner, button } = scoped(() => true);
  await settle();
  const standing = readings();
  button.remove();
  await settle();
  assert.equal(readings(), standing - 1, "a button out of the page");
  owner.remove();
  kept.remove();
  for (const control of controls) control.remove();
  await settle();
  assert.equal(readings(), baseline);
});

test("a row's keys and control cells follow what they read through get", () => {
  const mode = createStateAtom("a");
  const owner = document.createElement("section");
  const [first, second] = [0, 1].map(() => document.createElement("button"));
  owner.append(first, second);
  document.body.append(owner);
  let ran = 0;
  keys(owner, "Cells", [
    {
      id: "probe.cells",
      title: "Act",
      keys: (get) => [get(mode.atom)],
      control: (get) => (get(mode.atom) === "a" ? first : second),
      run: () => ran++,
    },
  ]);
  reflectFirstScopes();
  reflectKeys();
  try {
    assert.equal(owner.getAttribute("aria-keyshortcuts"), "a");
    mode.set("b");
    reflectKeys();
    assert.equal(owner.getAttribute("aria-keyshortcuts"), "b");
    second.click();
    assert.equal(ran, 1);
  } finally {
    owner.remove();
    mode.dispose();
  }
});

test("a key reading the place a node stands for follows the obligation that comes to hold it", async () => {
  const { placeOf } = await import("/runtime/records/current-target.js");
  applicationState.identify(1);
  applicationState.adopt(servedState());
  // A node in the chrome stands for no place on the page until an obligation holds it.
  const chrome = document.createElement("div");
  chrome.className = "lf-chrome";
  const widget = document.createElement("div");
  widget.id = "held-widget";
  chrome.append(widget);
  document.body.append(chrome);
  const { owner, offered } = scoped((get) => placeOf(get, widget) !== null);
  try {
    assert.deepEqual(offered(), { disabled: "true", key: null });
    applicationState.adopt(
      answer(
        {},
        {
          obligations: [
            {
              ...obligation,
              id: "widget:held-widget",
              source: {
                kind: "widget",
                id: "held-widget",
                subject: { kind: "element", id: "held-widget" },
              },
              prompt: { text: "Pick", target: "held-widget" },
            },
          ],
        },
      ),
    );
    reflectKeys();
    assert.deepEqual(offered(), { disabled: null, key: "p" });
  } finally {
    owner.remove();
    chrome.remove();
    applicationState.adopt(servedState());
  }
});

test("a contribution updated after it leaves hears nothing", async () => {
  const { registry } = documentRuntime;
  const { registerContribution } = await import("/runtime/features/contributions.js");
  const flag = createStateAtom(true);
  const target = document.createElement("section");
  document.body.append(target);
  const scope = {
    title: "Contributed",
    rows: [
      {
        id: "probe.contributed",
        title: "Run",
        keys: ["r"],
        when: (get) => get(flag.atom),
        run: () => {},
      },
    ],
  };
  const register = () =>
    registerContribution({
      key: "probe-contribution",
      target,
      read: () => ({
        entries: [
          {
            key: "run",
            icon: "check",
            label: "Run",
            activation: "probe.contributed",
            scope,
          },
        ],
      }),
    });
  register().unregister();
  await settled();
  const baseline = registry.getNodes().size;
  const registration = register();
  assert.ok(registry.getNodes().size > baseline, "a registration hears its entry");
  registration.unregister();
  registration.update();
  await settled();
  await settled();
  assert.equal(registry.getNodes().size, baseline);
  target.remove();
  flag.dispose();
});
