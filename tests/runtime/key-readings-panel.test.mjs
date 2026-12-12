/* A surface's keys follow what they read through `get`: a scope over a surface stands
   while the surface stands among the browser's layers, read again as the layer opens
   and closes rather than when a writer repaints the keys. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { reflectKeys } from "/runtime/dom/keyboard/scopes.js";
import { pageScope } from "/runtime/dom/keyboard/register.js";
import { stack } from "/runtime/dom/keyboard/dispatch.js";
import { hearLayers, nativeLayers } from "/runtime/dom/layer-stack.js";

// A reading through `get`, mounted as a reflection or a view is, and what it reads now.
const follow = (read) => {
  const atom = Atom.make(read);
  const stop = documentRuntime.registry.mount(atom);
  return { now: () => documentRuntime.registry.get(atom), stop };
};
const standing = (get, title) => stack(get).some((scope) => scope.title === title);

test("a modal surface's keys stand while it does", async () => {
  // The document's root hears its layers, and no root stands here.
  const stopHearing = hearLayers(document);
  const dialog = document.createElement("dialog");
  document.body.append(dialog);
  const withdraw = pageScope("page map", {
    title: "In the test dialog",
    root: () => dialog,
    at: (get) => nativeLayers(get).some(({ root }) => root === dialog),
    rows: [{ id: "test.dialog.key", touch: false, keys: ["F9"], title: "test key" }],
  });
  const reading = follow((get) => standing(get, "In the test dialog"));
  try {
    assert.equal(reading.now(), false);
    dialog.showModal();
    await Promise.resolve();
    reflectKeys();
    assert.equal(reading.now(), true);
    dialog.close();
    dialog.dispatchEvent(new Event("close"));
    reflectKeys();
    assert.equal(reading.now(), false);
  } finally {
    reading.stop();
    withdraw();
    stopHearing();
    dialog.remove();
  }
});
