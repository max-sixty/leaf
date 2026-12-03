/* A key's availability follows what its command's `when` reads through `get`: its
   button's `aria-disabled` and the key in its scope's `aria-keyshortcuts` move when the
   obligations or the user's place it read move, and are not read again when anything
   else does. Each element's and button's reading is let go of once it leaves. */
import assert from "node:assert/strict";
import test from "node:test";
import { keys, reflectFirstScopes, reflectKeys } from "/runtime/dom/keyboard/scopes.js";
import { focused } from "/runtime/dom/focus.js";
import { readObligations } from "/runtime/widget-api.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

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
  const { registry } = documentRuntime;
  // Settle the nodes the first reflection makes for the page as a whole.
  const warm = scoped(() => true);
  warm.owner.remove();
  await settled();
  reflectKeys();
  await settled();
  const baseline = registry.getNodes().size;
  const { owner } = scoped(() => true);
  assert.ok(registry.getNodes().size > baseline, "a standing scope is read");
  owner.remove();
  await settled();
  reflectKeys();
  await settled();
  await settled();
  assert.equal(registry.getNodes().size, baseline);
});
