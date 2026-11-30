/* How the runtime mounts a view of its own chrome (`mountChrome`, readings/effect-root.js):
   drawn at once into the node the runtime gives it, put away by what the mount returns,
   and, where the view fails, an empty box in its place with the failure reported, so
   the page goes on without it. */
import assert from "node:assert/strict";
import test from "node:test";
import { Html, Schema } from "/vendor/effect-ui.js";
import { mountChrome } from "/runtime/readings/effect-root.js";

const Count = Html.component({
  name: "Count",
  props: Schema.Struct({ count: Schema.Number }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    if (h.props.count < 0) throw new Error("no count below zero");
    return h.span.class("count").children(String(h.props.count));
  },
});

test("a chrome view draws as it mounts, and closing it takes its nodes away", () => {
  const box = document.createElement("div");
  const { root, close } = mountChrome(Count, { count: 3 }, box);
  assert.equal(box.querySelector(".count")?.textContent, "3");
  assert.equal(typeof root.setProps, "function");
  close();
  assert.equal(box.querySelector(".count"), null);
});

test("a chrome view that fails stands as an empty box and is reported", async (t) => {
  const reported = [];
  const report = globalThis.reportError;
  globalThis.reportError = (error) => reported.push(error);
  t.after(() => (globalThis.reportError = report));
  const box = document.createElement("div");
  mountChrome(Count, { count: -1 }, box);
  assert.equal(box.textContent, "");
  await Promise.resolve();
  assert.deepEqual(
    reported.map((error) => error.message),
    ["no count below zero"],
  );
});
