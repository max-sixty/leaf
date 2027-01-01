/* What a focused control keeps from a scope around it, as the keyboard reads where the
   user is (dom/keyboard/key-location.js) and what each key runs there
   (dom/keyboard/key-reading.js): a link keeps Enter, a button or a span offered as one
   Enter and Space; an option keeps only the letters its list types ahead with. */
import assert from "node:assert/strict";
import test from "node:test";
import { readAtom } from "../../browser/runtime/base/state-atom.js";
import {
  KEY_SCOPE,
  keyLocation,
} from "../../browser/runtime/dom/keyboard/key-location.js";
import { readKeys } from "../../browser/runtime/dom/keyboard/key-reading.js";
import { selectableAttributes } from "../../browser/runtime/lib/controls.js";
import { usePageInputs } from "./page-inputs.mjs";

usePageInputs();

// `element` carries the scope `name`, whose one command answers `keys`.
function scoped(element, name, keys) {
  element.setAttribute(KEY_SCOPE, name);
  return {
    scope: name,
    title: name,
    stands: "around",
    rows: [{ command: `${name}.act`, title: "act", keys, does: "runs" }],
  };
}
// The keys that run the scope's command where focus stands now.
const running = (scope) =>
  readKeys({ location: readAtom(keyLocation), scopes: [scope] }, true)
    .bindings.map(({ binding }) => binding)
    .sort();

test("Enter and Space on a link or button inside a container stay the control's", () => {
  const container = document.createElement("section");
  container.tabIndex = 0;
  const link = document.createElement("a");
  link.href = "#elsewhere";
  link.textContent = "elsewhere";
  const button = document.createElement("button");
  button.textContent = "Press";
  // A span offered as a button, so its words stay selectable, presses as a button does.
  const words = document.createElement("span");
  for (const [name, value] of Object.entries(selectableAttributes("button", "words")))
    words.setAttribute(name, value);
  words.tabIndex = 0;
  words.textContent = "Step one";
  container.append(link, button, words);
  document.body.append(container);
  const scope = scoped(container, "container", ["Enter", " "]);
  try {
    // The container answers its own presses.
    container.focus();
    assert.deepEqual(running(scope), [" ", "Enter"]);
    // Enter follows a link; Space is no link's press.
    link.focus();
    assert.deepEqual(running(scope), [" "]);
    // Both press a button, and so a span offered as one (lib/controls.js).
    for (const control of [button, words]) {
      control.focus();
      assert.deepEqual(running(scope), []);
    }
  } finally {
    container.remove();
  }
});

test("an option keeps only its list's typeahead letters, so its list hears the rest", () => {
  const list = document.createElement("div");
  list.setAttribute("role", "listbox");
  const option = document.createElement("div");
  option.setAttribute("role", "option");
  option.tabIndex = -1;
  option.textContent = "Apple";
  list.append(option);
  document.body.append(list);
  const scope = scoped(list, "list", ["ArrowDown", "End", "Enter", "a"]);
  try {
    option.focus();
    // A name's first letter moves the list's typeahead, whatever the list declares.
    assert.deepEqual(running(scope), ["ArrowDown", "End", "Enter"]);
  } finally {
    list.remove();
  }
});
