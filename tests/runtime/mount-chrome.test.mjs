/* How the runtime mounts a view of its own chrome (`mountChrome`, readings/effect-root.js):
   drawn at once into the node the runtime gives it, each mount its own root whose
   events reach only its owner, put away by what the mount returns, and, where the view
   fails, an empty box in its place with the failure reported, so the page goes on
   without it. */
import assert from "node:assert/strict";
import test from "node:test";
import { Component, Effect, Html, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";
import { afterDraw, mountChrome } from "/runtime/readings/effect-root.js";

const CountMessage = UiSchema.TaggedEnum({ Pressed: {} });
const CountEvent = UiSchema.TaggedEnum({ Pressed: { count: Schema.Number } });

const Count = Html.component({
  name: "Count",
  props: Schema.Struct({ count: Schema.Number }),
  model: Schema.Struct({}),
  message: CountMessage,
  events: CountEvent,
}).make({
  init: () => ({}),
  update: {
    Pressed: ($) => $.emit(CountEvent.Pressed({ count: $.props.count })),
  },
  view: (h) => {
    if (h.props.count < 0) throw new Error("no count below zero");
    return h.span.class("count").children(String(h.props.count));
  },
});

test("each chrome view draws as it mounts, updates and emits to its own owner, and closes", async (t) => {
  const mount = (count) => {
    const box = document.createElement("div");
    const heard = [];
    const mounted = mountChrome(Count, { count }, box, {
      onEmit: (event) => heard.push(event),
    });
    t.after(mounted.close);
    return { box, heard, ...mounted };
  };
  const one = mount(3);
  const two = mount(5);
  assert.equal(one.box.querySelector(".count")?.textContent, "3");
  assert.notEqual(one.root.path, two.root.path);

  one.root.setProps({ count: 4 });
  one.root.send(CountMessage.Pressed());
  await new Promise((drawn) => afterDraw(drawn));
  assert.equal(one.box.querySelector(".count")?.textContent, "4");
  assert.deepEqual(one.heard, [{ _tag: "Pressed", count: 4 }]);
  assert.deepEqual(two.heard, []);

  one.close();
  assert.equal(one.box.querySelector(".count"), null);
});

// A view whose Mount takes a while to let go, as one holding a library's element may.
const LetGo = Mount.make("LetGo", { args: {} }, () =>
  Effect.never.pipe(
    Effect.ensuring(Effect.sleep("5 millis")),
    Effect.as(Component.noop),
  ),
);
const Held = Html.component({
  name: "Held",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => h.span.class("held").onMount(LetGo({})),
});

test("closing a view whose cleanup waits frees its box for the next view at once", async () => {
  const box = document.createElement("div");
  const held = mountChrome(Held, {}, box);
  await new Promise((drawn) => afterDraw(drawn));
  held.close();
  const next = mountChrome(Count, { count: 1 }, box);
  assert.equal(box.querySelector(".held"), null);
  assert.equal(box.querySelector(".count")?.textContent, "1");
  next.close();
});

test("a chrome view that fails stands as an empty box and is reported once", async (t) => {
  const reported = [];
  const report = globalThis.reportError;
  globalThis.reportError = (error) => reported.push(error);
  t.after(() => (globalThis.reportError = report));
  const box = document.createElement("div");
  // The owner hears of the failure in the draw that failed, as the preview does to put
  // itself away and mount its face afresh for the next reading.
  let failures = 0;
  const { close } = mountChrome(Count, { count: -1 }, box, {
    onFailure: () => (failures += 1),
  });
  t.after(close);
  assert.equal(failures, 1);
  // An element stands where the view would, as a caller that measures it reads one.
  assert.deepEqual(
    [...box.children].map((node) => [node.localName, node.textContent]),
    [["span", ""]],
  );
  await Promise.resolve();
  assert.deepEqual(
    reported.map((error) => error.message),
    ["no count below zero"],
  );
  assert.equal(failures, 1);
});

test("an owner whose handling of an event throws is reported, and its view stays", async (t) => {
  const reported = [];
  const report = globalThis.reportError;
  globalThis.reportError = (error) => reported.push(error);
  t.after(() => (globalThis.reportError = report));
  const box = document.createElement("div");
  const heard = [];
  const { root, close } = mountChrome(Count, { count: 1 }, box, {
    onEmit: (event) => {
      heard.push(event);
      if (heard.length === 1) throw new Error("the owner's own defect");
    },
  });
  t.after(close);
  root.send(CountMessage.Pressed());
  assert.deepEqual(
    reported.map((error) => error.message),
    ["the owner's own defect"],
  );
  root.setProps({ count: 2 });
  root.send(CountMessage.Pressed());
  await new Promise((drawn) => afterDraw(drawn));
  assert.equal(box.querySelector(".count")?.textContent, "2");
  assert.deepEqual(heard, [
    { _tag: "Pressed", count: 1 },
    { _tag: "Pressed", count: 2 },
  ]);
});
