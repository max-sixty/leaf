/* How the runtime draws a view of its own chrome (`mountChrome`, readings/effect-root.js):
   drawn at once into the node the runtime gives it on its first draw, and in the flush
   on each later one, each view its own root whose events reach only its owner, keeping
   the user's place across each draw, put away by `close`, and, where the view fails, an
   empty box in its place with the failure reported, so the page goes on without it. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { focusDestination } from "/runtime/dom/focus.js";
import { mountChrome } from "/runtime/readings/effect-root.js";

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
    const view = mountChrome(Count, box, { onEmit: (event) => heard.push(event) });
    view.draw({ count });
    t.after(view.close);
    return { box, heard, view };
  };
  const one = mount(3);
  const two = mount(5);
  assert.equal(one.box.querySelector(".count")?.textContent, "3");

  const drawn = one.view.draw({ count: 4 });
  assert.equal(one.box.querySelector(".count")?.textContent, "3");
  // Code that reads the view after a draw another owner started waits on the same
  // promise, and on a settled one once no draw is pending.
  assert.equal(one.view.committed(), drawn);
  assert.equal(await drawn, true);
  assert.equal(one.box.querySelector(".count")?.textContent, "4");
  assert.equal(await one.view.committed(), true);
  await one.view.send(CountMessage.Pressed());
  assert.deepEqual(one.heard, [{ _tag: "Pressed", count: 4 }]);
  assert.deepEqual(two.heard, []);

  // Of two draws in one task, the later one's promise says it is the latest.
  const earlier = one.view.draw({ count: 6 });
  const later = one.view.draw({ count: 7 });
  assert.deepEqual(await Promise.all([earlier, later]), [false, true]);
  assert.equal(one.box.querySelector(".count")?.textContent, "7");

  one.view.close();
  assert.equal(one.box.querySelector(".count"), null);
});

// A Mount that writes the word its args give into its element.
const Writes = Mount.make(
  "Test.writes",
  { args: { word: Schema.String } },
  (element, _args, changes) =>
    Stream.runForEach(changes, ({ word }) =>
      Effect.sync(() => {
        element.textContent = word;
      }),
    ).pipe(Effect.as(Component.noop)),
);
const Written = Html.component({
  name: "Written",
  props: Schema.Struct({ words: Schema.Array(Schema.String) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.div.children(
      ...h.props.words.map((word, index) =>
        h.p.key(String(index)).onMount(Writes({ word })),
      ),
    ),
});

test("a draw's promise settles once its Mounts have written what it gave them", async (t) => {
  const box = document.createElement("div");
  const view = mountChrome(Written, box);
  view.draw({ words: ["first"] });
  t.after(view.close);
  await view.committed();
  const words = () => [...box.querySelectorAll("p")].map((p) => p.textContent);
  // A Mount given new args, and one a new row starts, as a thread's message words are
  // written (records/thread/transcript.ts, `Words`), have written by then, so what
  // reads the draw reads their words.
  await view.draw({ words: ["second"] });
  assert.deepEqual(words(), ["second"]);
  await view.draw({ words: ["third", "fourth"] });
  assert.deepEqual(words(), ["third", "fourth"]);
});

const Rows = Html.component({
  name: "Rows",
  props: Schema.Struct({ names: Schema.Array(Schema.String) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.div.children(
      ...h.props.names.map((name) =>
        h.button.key(name).attr("data-name", name).children(name),
      ),
    ),
});

test("a draw keeps the user on their control, or hands them to the stand-in where it takes it away", async (t) => {
  const box = document.createElement("div");
  const after = document.createElement("button");
  document.body.append(box, after);
  const view = mountChrome(Rows, box);
  view.draw({ names: ["a", "b"] });
  t.after(() => {
    view.close();
    box.remove();
    after.remove();
  });
  const row = (name) => box.querySelector(`[data-name="${name}"]`);
  focusDestination(row("b"), "move");

  assert.equal(await view.draw({ names: ["a", "b", "c"] }, after), true);
  assert.equal(document.activeElement, row("b"));

  assert.equal(await view.draw({ names: ["a"] }, after), true);
  assert.equal(document.activeElement, after);

  // A view closed before its draw commits holds nothing: the draw never comes.
  focusDestination(row("a"), "move");
  const closed = view.draw({ names: [] }, after);
  view.close();
  assert.equal(await closed, false);
  assert.notEqual(document.activeElement, after);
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
  const held = mountChrome(Held, box);
  await held.draw({});
  // Its Mount has started.
  await Promise.resolve();
  held.close();
  const next = mountChrome(Count, box);
  next.draw({ count: 1 });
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
  const view = mountChrome(Count, box, { onFailure: () => (failures += 1) });
  view.draw({ count: -1 });
  t.after(view.close);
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
  const view = mountChrome(Count, box, {
    onEmit: (event) => {
      heard.push(event);
      if (heard.length === 1) throw new Error("the owner's own defect");
    },
  });
  view.draw({ count: 1 });
  t.after(view.close);
  void view.send(CountMessage.Pressed());
  assert.deepEqual(
    reported.map((error) => error.message),
    ["the owner's own defect"],
  );
  void view.draw({ count: 2 });
  await view.send(CountMessage.Pressed());
  assert.equal(box.querySelector(".count")?.textContent, "2");
  assert.deepEqual(heard, [
    { _tag: "Pressed", count: 1 },
    { _tag: "Pressed", count: 2 },
  ]);
});
