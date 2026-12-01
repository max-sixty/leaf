/* What the tab keeps for a widget (state/tab-store.js): where `KeepInTab` keeps a
   widget's choice, under its own element, and what `keptInTab` reads back for the
   widget's next root. */
import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "/vendor/effect-ui.js";
import { keptInTab } from "/runtime/portable-api.js";
import { KeepInTab } from "/runtime/widget-services.js";
import { leafServices } from "/runtime/host/leaf-services.js";

/** @param {Element} element @param {string} name @param {string | null} value */
const keep = (element, name, value) =>
  Effect.runSync(KeepInTab.make({ name, value }).effect.pipe(leafServices(element)));

/** @param {string} tag @param {string} id */
const widget = (tag, id) => {
  const element = document.createElement(tag);
  element.id = id;
  return element;
};

test("each widget keeps what it names for the tab, apart from every other widget", () => {
  const walk = widget("lf-code", "walk");
  const run = widget("lf-code", "run");
  const other = widget("lf-diff", "walk");
  keep(walk, "wrap", "true");
  keep(walk, "notes", "hidden");
  keep(other, "wrap", "false");
  assert.equal(keptInTab(walk, "wrap"), "true");
  assert.equal(keptInTab(walk, "notes"), "hidden");
  assert.equal(keptInTab(other, "wrap"), "false");
  assert.equal(keptInTab(run, "wrap"), null);
  keep(walk, "wrap", null);
  assert.equal(keptInTab(walk, "wrap"), null);
  assert.equal(keptInTab(walk, "notes"), "hidden");
  assert.equal(keptInTab(other, "wrap"), "false");
  keep(walk, "notes", null);
  keep(other, "wrap", null);
});

test("no id or name a widget gives stands for another's", () => {
  const draft = widget("lf-file-editor", "draft");
  const part = widget("lf-file-editor", "draft:part");
  keep(draft, "part:text", "the draft's");
  assert.equal(keptInTab(part, "text"), null);
  keep(part, "text", "the part's");
  assert.equal(keptInTab(draft, "part:text"), "the draft's");
  keep(draft, "part:text", null);
  keep(part, "text", null);
});

test("a widget with no id keeps nothing, so none takes another's choice", () => {
  const first = document.createElement("lf-code");
  keep(first, "wrap", "true");
  assert.equal(keptInTab(first, "wrap"), null);
  assert.equal(keptInTab(document.createElement("lf-code"), "wrap"), null);
  assert.deepEqual(window.lfStorage.tabStore.keys(), []);
});
