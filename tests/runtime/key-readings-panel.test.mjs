/* The panel's keys follow what they read through `get`: a scope over a surface stands
   while the surface stands among the browser's layers, read again as the layer opens
   and closes rather than when a writer repaints the keys. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { reflectKeys } from "/runtime/dom/keyboard/scopes.js";
import { stack } from "/runtime/dom/keyboard/dispatch.js";

// A reading through `get`, mounted as a reflection or a view is, and what it reads now.
const follow = (read) => {
  const atom = Atom.make(read);
  const stop = documentRuntime.registry.mount(atom);
  return { now: () => documentRuntime.registry.get(atom), stop };
};
const standing = (get, title) => stack(get).some((scope) => scope.title === title);

test("the command reference's keys stand while it does", async () => {
  const { commandReferenceDialog, findCommands } =
    await import("/runtime/panel/page-keys/command-reference.js");
  document.body.append(commandReferenceDialog);
  const reading = follow((get) => standing(get, "In the command reference"));
  try {
    assert.equal(reading.now(), false);
    findCommands("");
    reflectKeys();
    assert.equal(commandReferenceDialog.open, true);
    assert.equal(reading.now(), true);
    commandReferenceDialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    reflectKeys();
    assert.equal(commandReferenceDialog.open, false);
    assert.equal(reading.now(), false);
  } finally {
    reading.stop();
    commandReferenceDialog.remove();
  }
});
